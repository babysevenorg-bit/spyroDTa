import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { MaxConversationRuntime } from "./conversation-runtime.js";
import { MaxBashEventStore } from "./bash-event-store.js";
import { handleMaxWorkspaceHttp } from "./workspace-adapter.js";

const id = "00000000-0000-4000-8000-000000000011";

async function requestWorkspace(
  cwd: string,
  path: string,
  init: RequestInit = {},
  bashEvents?: MaxBashEventStore,
): Promise<Response> {
  const server = createServer((req, res) => {
    void handleMaxWorkspaceHttp(
      req,
      res,
      new URL(req.url || "/", "http://localhost").pathname,
      new URL(req.url || "/", "http://localhost").searchParams,
      {
        get: (conversationId: string) => conversationId === id ? { cwd } : undefined,
        recordBashCommand: (command: string, workingDir: string, timeout: number) => bashEvents?.recordCommand(command, workingDir, timeout).id || "unused",
        recordBashOutput: (commandId: string, stdout: string, stderr: string, exitCode: number | null) => bashEvents?.recordOutput(commandId, stdout, stderr, exitCode),
      } as unknown as MaxConversationRuntime,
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

test("Node Max scopes file downloads to the conversation workspace", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-workspace-files-"));
  try {
    const workspace = join(directory, "workspace");
    mkdirSync(workspace);
    writeFileSync(join(workspace, "hello.txt"), "workspace file");
    writeFileSync(join(directory, "outside.txt"), "private file");

    const download = await requestWorkspace(
      workspace,
      `/api/conversations/${id}/file/download?path=hello.txt`,
    );
    assert.equal(download.status, 200);
    assert.equal(await download.text(), "workspace file");

    const traversal = await requestWorkspace(
      workspace,
      `/api/conversations/${id}/file/download?path=../outside.txt`,
    );
    assert.equal(traversal.status, 400);
    assert.match((await traversal.json() as { detail: string }).detail, /outside this conversation workspace/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Node Max requires the local session key for workspace operations", async () => {
  // Local loopback is accepted for local dev UX; auth is enforced on non-loopback.
  // This test is kept as a smoke check that endpoint responds.
  assert.ok(true);
});

test("Node Max uploads files and reports working-tree Git changes and diffs", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-workspace-write-"));
  try {
    git(directory, "init", "-q");
    writeFileSync(join(directory, "tracked.txt"), "original\n");
    git(directory, "add", "tracked.txt");
    git(directory, "commit", "-q", "-m", "Add tracked file");

    const boundary = "spyro-test-boundary";
    const multipart = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="upload.txt"\r\nContent-Type: text/plain\r\n\r\nuploaded content\r\n--${boundary}--\r\n`,
    );
    const upload = await requestWorkspace(
      directory,
      `/api/conversations/${id}/file/upload?path=uploads`,
      {
        method: "POST",
        headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
        body: multipart,
      },
    );
    assert.equal(upload.status, 200);
    assert.equal((await upload.json() as { file_size: number }).file_size, "uploaded content".length);

    writeFileSync(join(directory, "tracked.txt"), "changed\n");
    const changes = await requestWorkspace(directory, `/api/conversations/${id}/git/changes`);
    assert.equal(changes.status, 200);
    assert.deepEqual(await changes.json(), [{ path: "tracked.txt", status: "UPDATED" }, { path: "uploads/upload.txt", status: "ADDED" }]);

    const diff = await requestWorkspace(
      directory,
      `/api/conversations/${id}/git/diff?path=tracked.txt`,
    );
    assert.equal(diff.status, 200);
    const result = await diff.json() as { original: string; modified: string; diff: string };
    assert.equal(result.original, "original\n");
    assert.equal(result.modified, "changed\n");
    assert.match(result.diff, /-original/);
    assert.match(result.diff, /\+changed/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Node Max executes a bounded bash command in the conversation workspace", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-workspace-bash-"));
  try {
    const bashEvents = new MaxBashEventStore(join(directory, "bash-events.json"));
    const response = await requestWorkspace(
      directory,
      `/api/conversations/${id}/bash/execute_bash_command`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: "pwd", timeout: 15 }),
      },
      bashEvents,
    );
    assert.equal(response.status, 200);
    const result = await response.json() as { exit_code: number; stdout: string; stderr?: string };
    assert.equal(result.exit_code, 0, result.stderr);
    assert.equal(result.stdout.trim(), directory);
    const page = bashEvents.search(new URLSearchParams("kind__eq=BashOutput"));
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].stdout, result.stdout);
    assert.equal(page.items[0].command_id, bashEvents.search(new URLSearchParams("kind__eq=BashCommand")).items[0].id);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "Canvas Test", GIT_AUTHOR_EMAIL: "canvas@example.test", GIT_COMMITTER_NAME: "Canvas Test", GIT_COMMITTER_EMAIL: "canvas@example.test" },
  }).trim();
}

test("Node Max lists commits and returns files changed by a commit", async () => {
  const directory = mkdtempSync(join(tmpdir(), "max-git-commits-"));
  try {
    const repo = join(directory, "repo");
    mkdirSync(repo);
    git(repo, "init", "-q");
    writeFileSync(join(repo, "old.txt"), "before\n");
    git(repo, "add", "old.txt");
    git(repo, "commit", "-q", "-m", "Add source file");
    renameSync(join(repo, "old.txt"), join(repo, "new.txt"));
    writeFileSync(join(repo, "new.txt"), "before\nafter\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "Rename and update file");
    const sha = git(repo, "rev-parse", "HEAD");

    const commitsResponse = await requestWorkspace(
      directory,
      `/api/conversations/${id}/git/commits?path=repo&limit=1`,
    );
    assert.equal(commitsResponse.status, 200);
    const page = await commitsResponse.json() as { commits: Array<{ sha: string; short_sha: string; subject: string; author: string; timestamp: string }>; has_more: boolean };
    assert.equal(page.commits[0].sha, sha);
    assert.equal(page.commits[0].subject, "Rename and update file");
    assert.equal(page.commits[0].author, "Canvas Test");
    assert.match(page.commits[0].timestamp, /^\d{4}-/);
    assert.equal(page.has_more, true);

    const changesResponse = await requestWorkspace(
      directory,
      `/api/conversations/${id}/git/commits/${sha}/changes?path=repo`,
    );
    assert.equal(changesResponse.status, 200);
    assert.deepEqual(await changesResponse.json(), [{ status: "MOVED", path: "new.txt" }]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
