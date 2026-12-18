"use strict";
/**
 * Resolve the runtime dependency closure for Spyro's server and stage only the
 * platform-native files that the current desktop build can execute.
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SERVER = path.join(ROOT, "server");
const ROOT_MODULES = path.join(ROOT, "node_modules");
const SERVER_MODULES = path.join(SERVER, "node_modules");

const SERVER_PKG = JSON.parse(fs.readFileSync(path.join(SERVER, "package.json"), "utf8"));
const RUNTIME_ROOTS = Object.keys(SERVER_PKG.dependencies || {});

function collectDeps(roots = RUNTIME_ROOTS) {
  const found = new Map();
  const visited = new Set();
  const resolvePackage = (name, fromDir) => {
    let dir = fromDir;
    while (true) {
      const candidate = path.join(dir, "node_modules", name, "package.json");
      if (fs.existsSync(candidate)) return candidate;
      if (dir === ROOT) break;
      const parent = path.dirname(dir);
      if (parent === dir || !parent.startsWith(ROOT)) break;
      dir = parent;
    }
    const topLevel = path.join(ROOT_MODULES, name, "package.json");
    return fs.existsSync(topLevel) ? topLevel : null;
  };
  const visit = (name, fromDir = SERVER) => {
    const pkgPath = resolvePackage(name, fromDir);
    if (!pkgPath || !fs.existsSync(pkgPath)) {
      console.warn("  ⚠ missing runtime dependency:", name);
      return;
    }
    const pkgDir = path.dirname(pkgPath);
    if (visited.has(pkgDir)) return;
    visited.add(pkgDir);

    for (const modulesDir of [ROOT_MODULES, SERVER_MODULES]) {
      const marker = `${modulesDir}${path.sep}`;
      if (pkgDir.startsWith(marker)) {
        const packageName = path.relative(modulesDir, pkgDir);
        if (!packageName.startsWith("..")) found.set(packageName, pkgDir);
        break;
      }
    }

    const meta = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    for (const dep of Object.keys(meta.dependencies || {})) visit(dep, pkgDir);
    // Native libraries such as sharp keep their platform binary optional.
    // Include only optional packages that npm installed for this host.
    for (const dep of Object.keys(meta.optionalDependencies || {})) {
      if (resolvePackage(dep, pkgDir)) visit(dep, pkgDir);
    }
  };
  roots.forEach((name) => visit(name));
  return [...found].map(([name, source]) => ({ name, source }));
}

function pruneNativeDeps(stagedNodeModules, platform = process.platform, arch = process.arch) {
  const platformName = ({ win32: "win32", darwin: "darwin", linux: "linux" })[platform];
  const archName = ({ x64: "x64", arm64: "arm64" })[arch];
  if (!platformName || !archName) return;

  const ortBin = path.join(stagedNodeModules, "onnxruntime-node", "bin", "napi-v3");
  if (fs.existsSync(ortBin)) {
    for (const entry of fs.readdirSync(ortBin)) {
      if (entry !== platformName) fs.rmSync(path.join(ortBin, entry), { recursive: true, force: true });
    }
    const platformDir = path.join(ortBin, platformName);
    if (fs.existsSync(platformDir)) {
      for (const entry of fs.readdirSync(platformDir)) {
        if (entry !== archName) fs.rmSync(path.join(platformDir, entry), { recursive: true, force: true });
      }
      // Spyro's local matting runs on CPU and does not need CUDA or TensorRT.
      if (platformName === "linux") {
        const archDir = path.join(platformDir, archName);
        for (const entry of fs.readdirSync(archDir)) {
          if (/cuda|tensorrt/i.test(entry)) fs.rmSync(path.join(archDir, entry), { force: true });
        }
      }
    }
  }

  // The server selects Transformers.js's Node export. Browser/WebGPU runtimes
  // and WASM binaries are not needed in the desktop server payload.
  const ortWebDist = path.join(stagedNodeModules, "onnxruntime-web", "dist");
  if (fs.existsSync(ortWebDist)) {
    for (const entry of fs.readdirSync(ortWebDist)) {
      if (!/^ort\.node\.min\.(?:js|mjs)$/.test(entry)) {
        fs.rmSync(path.join(ortWebDist, entry), { recursive: true, force: true });
      }
    }
    const ortWeb = path.dirname(ortWebDist);
    for (const entry of fs.readdirSync(ortWeb)) {
      if (!["dist", "node_modules", "package.json"].includes(entry)) {
        fs.rmSync(path.join(ortWeb, entry), { recursive: true, force: true });
      }
    }
  }

  const transformers = path.join(stagedNodeModules, "@huggingface", "transformers");
  const transformerDist = path.join(transformers, "dist");
  if (fs.existsSync(transformerDist)) {
    for (const entry of fs.readdirSync(transformerDist)) {
      if (entry !== "transformers.node.mjs") {
        fs.rmSync(path.join(transformerDist, entry), { recursive: true, force: true });
      }
    }
    for (const entry of fs.readdirSync(transformers)) {
      if (!["dist", "node_modules", "package.json", "LICENSE"].includes(entry)) {
        fs.rmSync(path.join(transformers, entry), { recursive: true, force: true });
      }
    }
  }

  // The inference runtime itself only needs its JS entrypoint and native binary.
  const ortNode = path.join(stagedNodeModules, "onnxruntime-node");
  if (fs.existsSync(ortNode)) {
    for (const entry of fs.readdirSync(ortNode)) {
      if (!["dist", "bin", "node_modules", "package.json"].includes(entry)) {
        fs.rmSync(path.join(ortNode, entry), { recursive: true, force: true });
      }
    }
  }
}

module.exports = { collectDeps, pruneNativeDeps, RUNTIME_ROOTS };
