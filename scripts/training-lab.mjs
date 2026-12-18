import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function pickPort(preferred, reserved) {
  if (preferred && !reserved.has(preferred) && await canListen(preferred)) {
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
  if (!port || reserved.has(port)) throw new Error("Could not reserve a training lab port.");
  reserved.add(port);
  return port;
}

function canListen(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

const reserved = new Set([
  Number(process.env.PORT) || 0,
  Number(process.env.SPYRO_WEB_PORT) || 0,
  8791,
  5173,
].filter(Boolean));
const apiPort = await pickPort(Number(process.env.SPYRO_TRAINING_API_PORT) || 42179, reserved);
const webPort = await pickPort(Number(process.env.SPYRO_TRAINING_WEB_PORT) || 0, reserved);
const env = {
  ...process.env,
  SPYRO_TRAINING_PORT: String(apiPort),
  SPYRO_TRAINING_WEB_PORT: String(webPort),
  SPYRO_TRAINING_ROOT: path.join(root, "training-lab"),
};
console.log(`Spyro training lab API: http://localhost:${apiPort}`);
console.log(`Spyro training lab UI:  http://localhost:${webPort}`);
console.log("Lab data and workspaces are isolated from the main Studio workspace.");

const children = [
  spawn(process.execPath, [path.join(root, "server", "dist", "training-lab.js")], { cwd: root, env, stdio: "inherit" }),
  spawn(process.execPath, [path.join(root, "node_modules", "vite", "bin", "vite.js"), "--config", path.join(root, "training-lab", "vite.config.ts"), "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"], { cwd: root, env, stdio: "inherit" }),
];

let stopping = false;
function stop(signal = "SIGTERM") {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (!child.killed) child.kill(signal);
}
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
for (const child of children) {
  child.on("error", (error) => {
    console.error(`Training lab process failed: ${error.message}`);
    process.exitCode = 1;
    stop();
  });
  child.on("exit", (code) => {
    if (!stopping && code) {
      process.exitCode = code;
      stop();
    }
  });
}
