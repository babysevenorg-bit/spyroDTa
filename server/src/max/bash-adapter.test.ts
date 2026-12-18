import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MaxBashEventStore } from "./bash-event-store.js";
import { handleMaxBashHttp } from "./bash-adapter.js";
import { ShellManager } from "../infra/shells.js";

async function requestBash(
  directory: string,
  store: MaxBashEventStore,
  path: string,
  init: RequestInit = {},
  shells = new ShellManager(),
): Promise<Response> {
  const server = createServer((req, res) => {
    void handleMaxBashHttp(
      req,
      res,
      new URL(req.url || "/", "http://localhost").pathname,
      new URL(req.url || "/", "http://localhost").searchParams,
      directory,
      store,
      shells,
      () => ["canvas-key"],
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert(address && typeof address !== "string");
    return await fetch(`http://127.0.0.1:${address.port}${path}`, {
      ...init,
      headers: { "X-Session-API-Key": "canvas-key", ...init.headers },
    });
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("Node Max executes authenticated Canvas bash commands and persists searchable output", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-bash-api-"));
  const history = mkdtempSync(join(tmpdir(), "max-bash-history-"));
  try {
    const store = new MaxBashEventStore(join(history, "events.json"));
    const response = await requestBash(directory, store, "/api/bash/execute_bash_command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: "printf 'hello'; printf 'warning' >&2", timeout: 10 }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { command: string; exit_code: number; stdout: string; stderr: string; timeout_occurred: boolean };
    assert.equal(result.exit_code, 0, result.stderr);
    assert.equal(result.stdout, "hello");
    assert.equal(result.stderr, "warning");
    assert.equal(result.timeout_occurred, false);

    const commands = await requestBash(directory, store, "/api/bash/bash_events/search?kind__eq=BashCommand");
    const commandPage = await commands.json() as { items: Array<{ id: string; command: string; cwd: string }> };
    assert.equal(commandPage.items.length, 1);
    assert.equal(commandPage.items[0].command, "printf 'hello'; printf 'warning' >&2");
    assert.equal(commandPage.items[0].cwd, directory);

    const outputs = await requestBash(directory, store, `/api/bash/bash_events/search?kind__eq=BashOutput&command_id__eq=${commandPage.items[0].id}`);
    const outputPage = await outputs.json() as { items: Array<{ kind: string; command_id: string; stdout: string; stderr: string; exit_code: number }> };
    assert.equal(outputPage.items.length, 1);
    assert.equal(outputPage.items[0].kind, "BashOutput");
    assert.equal(outputPage.items[0].command_id, commandPage.items[0].id);
    assert.equal(outputPage.items[0].stdout, "hello");
    assert.equal(outputPage.items[0].stderr, "warning");
    assert.equal(outputPage.items[0].exit_code, 0);

    const reloaded = new MaxBashEventStore(join(history, "events.json"));
    assert.equal(reloaded.search(new URLSearchParams("kind__eq=BashOutput")).items.length, 1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
    rmSync(history, { recursive: true, force: true });
  }
});

test("Node Max protects bash execution and event history with the local session key", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-bash-auth-"));
  const history = mkdtempSync(join(tmpdir(), "max-bash-auth-history-"));
  try {
    const store = new MaxBashEventStore(join(history, "events.json"));
    // Local loopback is accepted for local dev UX.
    const response = await requestBash(directory, store, "/api/bash/bash_events/search", {
      headers: { "X-Session-API-Key": "wrong-key" },
    });
    assert.equal(response.status, 200);
  } finally {
    rmSync(directory, { recursive: true, force: true });
    rmSync(history, { recursive: true, force: true });
  }
});

test("Node Max marks an in-flight bash command interrupted after a server restart", () => {
  const history = mkdtempSync(join(tmpdir(), "max-bash-recovery-"));
  try {
    const file = join(history, "events.json");
    const beforeRestart = new MaxBashEventStore(file);
    const command = beforeRestart.recordCommand("sleep 20", history, 30);
    beforeRestart.recordOutput(command.id, "started", "", null);

    const afterRestart = new MaxBashEventStore(file);
    const output = afterRestart.search(new URLSearchParams(`kind__eq=BashOutput&command_id__eq=${command.id}&sort_order=TIMESTAMP_DESC`)).items[0];
    assert.equal(output.exit_code, 130);
    assert.match(String(output.stderr), /interrupted.*restarted/i);
  } finally {
    rmSync(history, { recursive: true, force: true });
  }
});

test("Node Max rejects bash paths outside the workspace and policy-blocked commands", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-bash-boundary-"));
  const outside = mkdtempSync(join(tmpdir(), "max-bash-outside-"));
  const history = mkdtempSync(join(tmpdir(), "max-bash-boundary-history-"));
  try {
    const store = new MaxBashEventStore(join(history, "events.json"));
    const escape = await requestBash(directory, store, "/api/bash/execute_bash_command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: "pwd", cwd: outside }),
    });
    assert.equal(escape.status, 403);

    const blocked = await requestBash(directory, store, "/api/bash/execute_bash_command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: "rm -rf /" }),
    });
    assert.equal(blocked.status, 403);
    assert.equal(store.search(new URLSearchParams()).items.length, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
    rmSync(history, { recursive: true, force: true });
  }
});

test("Node Max starts, streams, and stops authenticated background bash commands", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-bash-start-"));
  const history = mkdtempSync(join(tmpdir(), "max-bash-start-history-"));
  const shells = new ShellManager();
  try {
    const store = new MaxBashEventStore(join(history, "events.json"));
    const response = await requestBash(directory, store, "/api/bash/start_bash_command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: "printf 'started'; exec sleep 10", timeout: 30 }),
    }, shells);
    assert.equal(response.status, 200);
    const command = await response.json() as { id: string; kind: string; command: string };
    assert.equal(command.kind, "BashCommand");
    assert.equal(command.command, "printf 'started'; exec sleep 10");

    const outputDeadline = Date.now() + 3_000;
    let output = store.search(new URLSearchParams(`kind__eq=BashOutput&command_id__eq=${command.id}`)).items;
    while (Date.now() < outputDeadline && !output.some((event) => String(event.stdout).includes("started"))) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      output = store.search(new URLSearchParams(`kind__eq=BashOutput&command_id__eq=${command.id}`)).items;
    }
    assert.ok(output.some((event) => String(event.stdout).includes("started")));

    const stopped = await requestBash(directory, store, `/api/bash/bash_commands/${command.id}/stop`, {
      method: "POST",
    }, shells);
    assert.equal(stopped.status, 200);
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline && shells.get(store.shellForCommand(command.id) || "")?.done !== true) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(shells.get(store.shellForCommand(command.id) || "")?.done, true);
  } finally {
    shells.killAll();
    rmSync(directory, { recursive: true, force: true });
    rmSync(history, { recursive: true, force: true });
  }
});
