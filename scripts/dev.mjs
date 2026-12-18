import { createServer } from "node:net";
import { spawn } from "node:child_process";

function canBind(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

async function choosePort(preferred, reserved) {
  if (!reserved.has(preferred) && await canBind(preferred)) {
    reserved.add(preferred);
    return preferred;
  }
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolve) => server.close(resolve));
  if (!port || reserved.has(port)) throw new Error(`No available localhost port found near ${preferred}.`);
  reserved.add(port);
  return port;
}

const reserved = new Set();
const maxIngressPort = Number(process.env.SPYRO_MAX_INGRESS_PORT) || 8000;
const maxBackendPort = Number(process.env.SPYRO_MAX_BACKEND_PORT) || 18000;
const maxAutomationPort = Number(process.env.SPYRO_MAX_AUTOMATION_PORT) || 18001;
const maxWebPort = Number(process.env.SPYRO_MAX_WEB_PORT) || 3001;
const maxVscodePort = maxBackendPort + 1000;
const maxLiteMode = process.argv.includes("--max-lite");
const apiPort = await choosePort(Number(process.env.CLAUDE_FREE_PORT || process.env.PORT) || 8791, reserved);
const webPort = await choosePort(Number(process.env.SPYRO_WEB_PORT) || 5173, reserved);
const builderPort = await choosePort(Number(process.env.SPYRO_BUILDER_PORT) || 4100, reserved);
const env = {
  ...process.env,
  PORT: String(apiPort),
  SPYRO_SERVER_PORT: String(apiPort),
  SPYRO_WEB_PORT: String(webPort),
  SPYRO_API_URL: `http://127.0.0.1:${apiPort}`,
  SPYRO_EMBEDDED: "1",
  BUILDER_PORT: String(builderPort),
  SPYRO_BUILDER_PORT: String(builderPort),
  // Node Max runtime is the default (no Python backend/fallback).
  SPYRO_MAX_RUNTIME: process.env.SPYRO_MAX_RUNTIME || "node",
  SPYRO_RESERVED_PORTS: [...new Set([
    8791, 5173, 4100, apiPort, webPort, builderPort,
  ])].join(","),
  VITE_SPYRO_MAX_URL:
    process.env.VITE_SPYRO_MAX_URL ||
    `http://localhost:${apiPort}/max/conversations`,
};

if (maxLiteMode) {
  console.log(`Spyro API for Max: http://localhost:${apiPort}`);
  console.log(`Spyro Max Lite UI: http://localhost:${apiPort}/max/conversations`);
  console.log("Lite mode skips the Studio UI and Builder.");
} else {
  console.log(`Spyro development API: http://localhost:${apiPort}`);
  console.log(`Spyro development UI:  http://localhost:${webPort}`);
  console.log(`Spyro Max (Node):      http://localhost:${apiPort}/max/conversations`);
  console.log(`Reserved for Spyro; project servers must use other ports.`);
}

const maxIsExternal = process.env.SPYRO_MAX_EXTERNAL === "1";
// Max backend is now Node-native inside the Spyro server (no Python/uvx).
const services = maxLiteMode
  ? ["npm:dev:server"]
  : ["npm:dev:server", "npm:dev:web", "npm:dev:builder"];
const names = maxLiteMode ? ["server"] : ["server", "web", "builder"];
const colors = maxLiteMode ? ["blue"] : ["blue", "green", "yellow"];
if (!maxLiteMode && maxIsExternal) {
  console.log("Max is served by Studio (Node runtime); external Max flag ignored.");
}

const child = spawn("concurrently", [
  "--kill-others", "-n", names.join(","), "-c", colors.join(","), ...services,
], { stdio: "inherit", env, shell: process.platform === "win32" });

const stop = (signal) => {
  if (!child.killed) child.kill(signal);
};
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
child.on("error", (error) => {
  console.error(`Could not start the development processes: ${error.message}`);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
