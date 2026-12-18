import { spawn } from "node:child_process";

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const useStaticFrontend = process.env.SPYRO_MAX_FRONTEND === "static";
const liteMode = process.argv.includes("--lite");

// Fully migrated Node Max runtime: Max UI + API are served by Spyro Studio.
// No Python agent-server/automation process is needed.
if (process.env.SPYRO_MAX_RUNTIME !== "python") {
  const studioPort = process.env.SPYRO_SERVER_PORT || process.env.PORT || "8791";
  const url = process.env.VITE_SPYRO_MAX_URL || `http://localhost:${studioPort}/max/conversations`;
  console.log(`Spyro Max (Node runtime): served by Studio at ${url}`);
  console.log("Python Max backend is disabled (SPYRO_MAX_RUNTIME=node). No fallback dependency.");
  // Keep process alive so concurrently doesn't treat it as exited.
  setInterval(() => {}, 1 << 30);
  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
} else {
  // Legacy Python fallback (explicit opt-in only).
  const npmScript = useStaticFrontend
    ? "dev:static"
    : liteMode
      ? "dev:minimal"
      : "dev";
  const npmArgs = ["--prefix", "OpenHands-main", "run", npmScript];
  if (useStaticFrontend) npmArgs.push("--", "--skip-build");
  const env = {
    ...process.env,
    DEBUG: "false",
    PORT: process.env.SPYRO_MAX_INGRESS_PORT || "8000",
    OH_CANVAS_SAFE_BACKEND_PORT: process.env.SPYRO_MAX_BACKEND_PORT || "18000",
    OH_CANVAS_SAFE_AUTOMATION_PORT: process.env.SPYRO_MAX_AUTOMATION_PORT || "18001",
    OH_CANVAS_SAFE_VITE_PORT: process.env.SPYRO_MAX_WEB_PORT || "3001",
    SPYRO_MAX_LITE: liteMode ? "1" : "0",
    ...(liteMode && !process.env.VITE_SPYRO_MAX_URL
      ? { VITE_SPYRO_MAX_URL: "http://localhost:3001/conversations" }
      : {}),
  };

  console.log(
    `Starting legacy Spyro Max Python stack: UI on :${env.OH_CANVAS_SAFE_VITE_PORT}, Agent Server on :${env.OH_CANVAS_SAFE_BACKEND_PORT}${liteMode ? " (Automation disabled)" : " with Automation"}.`,
  );

  const child = spawn(npmCommand, npmArgs, {
    stdio: "inherit",
    env,
    shell: process.platform === "win32",
  });

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      if (!child.killed) child.kill(signal);
    });
  }

  child.on("error", (error) => {
    console.error(`Could not start Spyro Max: ${error.message}`);
    process.exitCode = 1;
  });

  child.on("exit", (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}
