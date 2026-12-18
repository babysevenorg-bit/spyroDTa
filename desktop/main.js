"use strict";
/**
 * Spyro Studio — native desktop shell.
 *
 * Runs the local Node server as a child process and shows it in a real OS
 * window. No browser, no "open a link". Everything stays on this machine.
 *
 * Spyro Max (OpenHands builder) is NOT embedded in Electron. Instead, the
 * user runs the max stack separately (`npm run dev:static` or the max server)
 * and clicks "Open Spyro Max Builder" in the menu to open it in their web
 * browser. This keeps Electron simple and cross-platform (Windows + Linux)
 * without bundling Python/uvx backends inside the app.
 */
const { app, BrowserWindow, Menu, shell, dialog, nativeImage, ipcMain } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const { spawn } = require("node:child_process");

const APP_NAME = "Spyro Studio";
const IS_MAC = process.platform === "darwin";
const IS_WIN = process.platform === "win32";
const IS_LINUX = process.platform === "linux";

const MAX_BUILDER_URL = "http://localhost:8000";

/* ---- GPU handling ------------------------------------------------------ */
function configureGPU() {
  const forceGPU = process.env.SPYRO_STUDIO_GPU === "1";
  const disableGPU =
    process.env.SPYRO_STUDIO_GPU === "0" ||
    process.argv.includes("--disable-gpu") ||
    process.argv.includes("--safe") ||
    IS_LINUX;

  if (disableGPU && !forceGPU) {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch("disable-gpu");
    app.commandLine.appendSwitch("disable-gpu-compositing");
    app.commandLine.appendSwitch("use-gl", "swiftshader");
    app.commandLine.appendSwitch("disable-features", "Vulkan,VaapiVideoDecoder,VaapiVideoEncoder");
    app.commandLine.appendSwitch("use-angle", "swiftshader");
  } else if (IS_LINUX && forceGPU) {
    app.commandLine.appendSwitch("disable-features", "Vulkan");
  }

  if (IS_MAC) {
    app.commandLine.appendSwitch("disable-gpu-compositing");
  }
  if (IS_WIN && disableGPU) {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch("disable-gpu");
    app.commandLine.appendSwitch("disable-gpu-compositing");
    app.commandLine.appendSwitch("use-gl", "swiftshader");
  }
}

configureGPU();

/* ------------------------------------------------------------------ paths */

function resource(...p) {
  return path.join(process.resourcesPath || path.join(__dirname, ".."), ...p);
}

function serverEntry() {
  const packaged = resource("app", "server", "dist", "index.js");
  if (fs.existsSync(packaged)) return packaged;
  const dev = path.join(__dirname, "..", "server", "dist", "index.js");
  if (fs.existsSync(dev)) return dev;
  return null;
}

function nodeBinary() {
  const candidates = IS_WIN
    ? [resource("runtime", "node.exe"), resource("node.exe")]
    : [resource("runtime", "bin", "node"), resource("bin", "node"), resource("node"),
       "/usr/bin/node", "/usr/local/bin/node", "/bin/node"];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  // Last resort: use process.execPath with ELECTRON_RUN_AS_NODE
  return process.execPath;
}

function iconPath() {
  const cands = IS_MAC
    ? [resource("app", "build", "icon.icns"), path.join(__dirname, "build", "icon.icns")]
    : IS_WIN
      ? [resource("app", "build", "icon.ico"), path.join(__dirname, "build", "icon.ico")]
      : [resource("app", "build", "icon.png"), path.join(__dirname, "build", "icon.png")];
  return cands.find((c) => fs.existsSync(c)) || null;
}

/* ------------------------------------------------------------------ state */

let server = null;
let win = null;
let quitting = false;
let restartingServer = false;
let port = 0;
let serverExitTimer = null;
const DEFAULT_SERVER_PORT = 8791;
const SERVER_SETTINGS_FILE = "server-settings.json";

function readServerSettings() {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), SERVER_SETTINGS_FILE), "utf8"));
    const configuredPort = Number(value.port);
    if (Number.isInteger(configuredPort) && configuredPort >= 1024 && configuredPort <= 65535) {
      return { port: configuredPort };
    }
  } catch { /* use the default on first launch or invalid settings */ }
  return { port: DEFAULT_SERVER_PORT };
}

function writeServerSettings(settings) {
  const file = path.join(app.getPath("userData"), SERVER_SETTINGS_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2), "utf8");
}

/* ---------------------------------------------------------------- helpers */

function probe(url, timeout = 1200) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.setTimeout(timeout, () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

async function waitForServer(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    if (await probe(url)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function isPortAvailable(candidate) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once("error", () => resolve(false));
    tester.listen(candidate, "127.0.0.1", () => tester.close(() => resolve(true)));
  });
}

async function findFreePort(preferred) {
  if (await isPortAvailable(preferred)) return preferred;
  for (let p = preferred + 1; p < preferred + 40; p++) {
    if (await isPortAvailable(p)) return p;
  }
  return preferred;
}

let serverErrorLog = "";

function startServer() {
  const entry = serverEntry();
  if (!entry) {
    dialog.showErrorBox(
      APP_NAME,
      "Could not find the Spyro Studio server.\n\n" +
        "Expected it in the app resources. Reinstall Spyro Studio.",
    );
    app.quit();
    return;
  }

  const nb = nodeBinary();
  console.log("[debug] nodeBinary:", nb);
  console.log("[debug] serverEntry:", entry);
  console.log("[debug] port:", port);
  server = spawn(nb, [entry], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PORT: String(port),
      CLAUDE_FREE_DESKTOP: "1",
      ELECTRON_RUN_AS_NODE: "1",
    },
    windowsHide: true,
  });

  server.stdout.on("data", (d) => {
    const s = d.toString();
    if (process.env.CLAUDE_FREE_DEBUG) process.stdout.write("[server] " + s);
  });
  server.stderr.on("data", (d) => {
    const s = d.toString();
    serverErrorLog += s;
    if (serverErrorLog.length > 4000) serverErrorLog = serverErrorLog.slice(-4000);
    if (process.env.CLAUDE_FREE_DEBUG) process.stderr.write("[server!] " + s);
  });

  server.on("exit", (code) => {
    server = null;
    if (!quitting && !restartingServer && code !== 0) {
      const tail = serverErrorLog
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-8)
        .join("\n");
      dialog.showErrorBox(
        APP_NAME,
        "The Spyro Studio server stopped unexpectedly (code " + code + ")." +
          (tail ? "\n\nLast output:\n" + tail : ""),
      );
      app.quit();
    }
  });
}

function stopServer() {
  if (!server) return;
  const s = server;
  server = null;
  if (serverExitTimer) { clearTimeout(serverExitTimer); serverExitTimer = null; }
  try {
    if (IS_WIN) {
      spawn("taskkill", ["/pid", String(s.pid), "/T", "/F"], { windowsHide: true });
    } else {
      try { s.kill("SIGTERM"); } catch { /* already gone */ }
      // If the Node/Electron child ignores SIGTERM (or spawned its own children),
      // force-kill it so the desktop process can fully exit and relaunch cleanly.
      serverExitTimer = setTimeout(() => {
        try { s.kill("SIGKILL"); } catch { /* already gone */ }
      }, 2000);
      s.once("exit", () => {
        if (serverExitTimer) { clearTimeout(serverExitTimer); serverExitTimer = null; }
      });
    }
  } catch { /* already gone */ }
}

function stopServerAndWait() {
  if (!server) return Promise.resolve();
  const current = server;
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      try { if (!IS_WIN) current.kill("SIGKILL"); } catch { /* already gone */ }
      resolve();
    }, 3000);
    current.once("exit", () => {
      clearTimeout(timeout);
      if (server === current) server = null;
      resolve();
    });
    stopServer();
  });
}

ipcMain.handle("server:get-config", () => ({
  host: "127.0.0.1",
  port,
  url: `http://127.0.0.1:${port}`,
  autoStart: true,
}));

ipcMain.handle("server:set-port", async (_event, requestedPort) => {
  const preferred = Number(requestedPort);
  if (!Number.isInteger(preferred) || preferred < 1024 || preferred > 65535) {
    return { ok: false, error: "Enter a port between 1024 and 65535." };
  }
  writeServerSettings({ port: preferred });
  if (preferred === port) return { ok: true, ...(await getServerConfig()) };

  restartingServer = true;
  try {
    await stopServerAndWait();
    port = await findFreePort(preferred);
    startServer();
    const ready = await waitForServer(`http://127.0.0.1:${port}/api/state`);
    if (!ready) return { ok: false, error: `Spyro could not start on port ${port}.` };
    const result = { ok: true, ...(await getServerConfig()) };
    if (win && !win.isDestroyed()) {
      setTimeout(() => {
        if (win && !win.isDestroyed()) win.loadURL(`${result.url}/`);
      }, 100);
    }
    return result;
  } finally {
    restartingServer = false;
  }
});

ipcMain.handle("max-builder:open", () => {
  shell.openExternal(MAX_BUILDER_URL);
  return { ok: true, url: MAX_BUILDER_URL };
});

ipcMain.handle("max-builder:status", () => {
  return { url: MAX_BUILDER_URL };
});

function getServerConfig() {
  return { host: "127.0.0.1", port, url: `http://127.0.0.1:${port}`, autoStart: true };
}

/* ------------------------------------------------------------------ window */

function createWindow() {
  const icon = iconPath();

  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: APP_NAME,
    backgroundColor: "#1f1e1d",
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.once("ready-to-show", () => win.show());

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`) && !url.startsWith(`http://localhost:${port}`)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  win.on("closed", () => {
    win = null;
  });

  win.loadURL(`http://127.0.0.1:${port}/`);
}

function buildMenu() {
  const template = [
    ...(IS_MAC ? [{ role: "appMenu" }] : []),
    {
      label: "File",
      submenu: [
        {
          label: "New Chat",
          accelerator: "CmdOrCtrl+N",
          click: () => win && win.webContents.executeJavaScript("window.dispatchEvent(new CustomEvent('cf:new-chat'))"),
        },
        {
          label: "Open Spyro Max Builder in Browser",
          accelerator: "CmdOrCtrl+B",
          click: () => {
            shell.openExternal(MAX_BUILDER_URL);
          },
        },
        { type: "separator" },
        {
          label: "Settings",
          accelerator: "CmdOrCtrl+,",
          click: () => win && win.webContents.executeJavaScript("window.dispatchEvent(new CustomEvent('cf:open-settings'))"),
        },
        { type: "separator" },
        IS_MAC ? { role: "close" } : { role: "quit", label: "Quit " + APP_NAME },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" }, { role: "redo" }, { type: "separator" },
        { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" }, { role: "forceReload" }, { type: "separator" },
        { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        {
          label: "About " + APP_NAME,
          click: () =>
            dialog.showMessageBox(win, {
              type: "info",
              title: "About " + APP_NAME,
              message: APP_NAME,
              detail:
                "Version " + app.getVersion() +
                "\n\nSpyro Technologies — AI & software development studio.\n" +
                "A free, provider-agnostic AI coding agent and agentic builder.\n" +
                "Spyro Technologies — AI & software development studio.\n" +
                "Everything runs locally on this machine.\n\n" +
                "Owner: Lewis Kariuki, Senior Developer & Owner of Spyro Technologies.\n" +
                "Agent: AI coding agent for web developers, machine learning students, and maker projects.",
              buttons: ["OK"],
            }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ------------------------------------------------------------------- boot */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
      return;
    }
    // The previous instance may be alive without a visible window (e.g. after a
    // close/quit glitch). Re-create the window instead of leaving the user stuck.
    if (!quitting && port) {
      createWindow();
    }
  });

  /* ------------------------------------------------------------------ onboarding */
  let onboardingWin = null;

  function createOnboardingWindow() {
    onboardingActive = true;
    onboardingWin = new BrowserWindow({
      width: 720,
      height: 600,
      resizable: false,
      frame: false,
      transparent: false,
      backgroundColor: "#0f0f23",
      center: true,
      icon: iconPath(),
      webPreferences: {
        preload: path.join(__dirname, "onboarding-preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    const onboardingPath = path.join(__dirname, "onboarding.html");
    if (fs.existsSync(onboardingPath)) {
      onboardingWin.loadFile(onboardingPath);
    } else {
      // Fallback: skip onboarding if file missing
      onboardingWin.close();
      onboardingWin = null;
      onboardingActive = false;
      return false;
    }
    // Fallback: if the window is closed for any reason, proceed to main app
    onboardingWin.on("closed", () => {
      onboardingWin = null;
      onboardingActive = false;
      if (onboardingResolve) {
        onboardingResolve();
        onboardingResolve = null;
      }
    });
    return true;
  }

  function checkResourceAvailability() {
    const maxBuildExists =
      fs.existsSync(resource("app", "max-build", "index.html")) ||
      fs.existsSync(resource("app", "OpenHands-main", "build", "index.html")) ||
      fs.existsSync(path.join(__dirname, "..", "OpenHands-main", "build", "index.html"));

    return {
      node: { available: true, bundled: !!nodeBinary() },
      build: { available: maxBuildExists, bundled: maxBuildExists },
    };
  }

  function commandExistsSync(cmd) {
    try {
      const r = require("node:child_process").spawnSync(
        IS_WIN ? "where.exe" : "sh",
        IS_WIN ? [cmd] : ["-c", `command -v ${cmd}`],
        { stdio: "pipe" },
      );
      return r.status === 0;
    } catch {
      return false;
    }
  }

  ipcMain.handle("check-resources", async () => {
    return checkResourceAvailability();
  });

  ipcMain.handle("install-resource", async (event, resourceId) => {
    const sendProgress = (percent, text) => {
      if (onboardingWin && !onboardingWin.isDestroyed()) {
        onboardingWin.webContents.send("install-progress", { percent, text });
      }
    };

    try {

      if (resourceId === "build") {
        sendProgress(100, "Build assets ready");
        return { success: true };
      }
      if (resourceId === "node") {
        sendProgress(100, "Node.js ready");
        return { success: true };
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  let onboardingResolve = null;

  ipcMain.handle("complete-setup", async () => {
    // Just resolve the promise - the main flow will close onboarding after creating the main window
    if (onboardingResolve) {
      onboardingResolve();
      onboardingResolve = null;
    }
    return { success: true };
  });

  app.whenReady().then(async () => {
    const saved = readServerSettings();
    const preferred = Number(process.env.CLAUDE_FREE_PORT || process.env.PORT) || saved.port || DEFAULT_SERVER_PORT;
    port = await findFreePort(preferred);
    if (port !== preferred) {
      process.stdout.write(`Port ${preferred} is busy — using ${port} instead.\n`);
    }

    // Skip onboarding for now - go straight to main app
    process.stdout.write("[debug] Skipping onboarding, starting server directly...\n");

    process.stdout.write("[debug] Starting server...\n");
    startServer();

    const ready = await waitForServer(`http://127.0.0.1:${port}/api/state`);
    process.stdout.write("[debug] Server ready: " + ready + "\n");
    if (!ready) {
      console.log("[debug] Server error log:", serverErrorLog);
      dialog.showErrorBox(
        APP_NAME,
        "Spyro Studio did not start.\n\nPort " + port + " may already be in use by another copy.\n" +
          "Set CLAUDE_FREE_PORT to a free port and try again.\n\n" + serverErrorLog.slice(-500),
      );
      app.quit();
      return;
    }


    buildMenu();
    createWindow();
    // Close onboarding window after main window is created
    onboardingActive = false;
    if (onboardingWin && !onboardingWin.isDestroyed()) {
      onboardingWin.close();
      onboardingWin = null;
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

let onboardingActive = false;

app.on("window-all-closed", () => {
  // Don't quit during onboarding — the onboarding window closes before the main window opens
  if (onboardingActive) return;
  quitting = true;
  stopServer();
  if (!IS_MAC) {
    app.quit();
    // Fallback: if a stray child keeps the event loop alive, force exit so the
    // AppImage can be launched again cleanly.
    setTimeout(() => { try { app.exit(0); } catch { process.exit(0); } }, 1500).unref?.();
  }
});

app.on("before-quit", () => {
  quitting = true;
  stopServer();
});

process.on("exit", () => {
  stopServer();
});