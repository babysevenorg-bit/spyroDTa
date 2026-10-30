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
  for (let port = preferred; port <= 65535; port += 1) {
    if (!reserved.has(port) && await canBind(port)) {
      reserved.add(port);
      return port;
    }
  }
  throw new Error(`No available localhost port found from ${preferred} upward.`);
}

const reserved = new Set();
const apiPort = await choosePort(Number(process.env.CLAUDE_FREE_PORT || process.env.PORT) || 8791, reserved);
const webPort = await choosePort(Number(process.env.SPYRO_WEB_PORT) || 5173, reserved);
const env = {
  ...process.env,
  PORT: String(apiPort),
  SPYRO_SERVER_PORT: String(apiPort),
  SPYRO_WEB_PORT: String(webPort),
  SPYRO_RESERVED_PORTS: [...new Set([8791, 5173, apiPort, webPort])].join(","),
};

console.log(`Spyro development API: http://localhost:${apiPort}`);
console.log(`Spyro development UI:  http://localhost:${webPort}`);
console.log(`Reserved for Spyro; project servers must use other ports.`);

const child = spawn("concurrently", [
  "--kill-others", "-n", "server,web", "-c", "blue,green",
  "npm:dev:server", "npm:dev:web",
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
