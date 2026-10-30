import { cp, mkdir, lstat, symlink } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const SKIP_NAMES = new Set([
  ".git", "node_modules", ".spyro-agent-workspaces", "dist", "dist-bundle", "dist-desktop",
  "dist-package", ".desktop-stage", ".smoke-home", "coverage", ".next", ".cache",
  ".venv", "venv", "__pycache__", "claude-spyro", "spyro-releases",
  "claude-free-spyro-0.1.0",
]);

function safeSegment(value: string): string {
  return value.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "agent";
}

/**
 * Make a real source copy for a named beta-agent run. Dependency trees,
 * repository metadata, generated output and common secret files stay out of
 * the copy. The parent project is never the agent's working directory.
 */
export async function createAgentWorkspace(source: string, agentName: string, runId: string): Promise<string> {
  const sourceName = safeSegment(basename(source));
  const destination = join(homedir(), ".claude-free", "agent-workspaces", sourceName, `${safeSegment(agentName)}-${safeSegment(runId)}`);
  await mkdir(destination, { recursive: true });
  await cp(source, destination, {
    recursive: true,
    errorOnExist: false,
    force: true,
    filter: async (path) => {
      const relative = path.slice(source.length).replace(/^[\\/]+/, "");
      if (!relative) return true;
      const segments = relative.split(/[\\/]/);
      const name = segments[segments.length - 1] || "";
      if (segments.some((part) => SKIP_NAMES.has(part))) return false;
      if (/^(?:\.env(?:\..*)?|credentials?\.json|id_rsa|id_ed25519|.*\.(?:pem|key|p12|pfx))$/i.test(name)) return false;
      if (segments.some((part) => [".aws", ".ssh", ".gnupg", ".azure"].includes(part.toLowerCase()))) return false;
      try {
        if ((await lstat(path)).isSymbolicLink()) return false;
      } catch {
        return false;
      }
      return true;
    },
  });

  // Reuse installed dependencies read-only by convention through a symlink.
  // The project itself is copied; its package files and source edits are not
  // shared with the user's active workspace.
  try {
    const sourceModules = join(source, "node_modules");
    if ((await lstat(sourceModules)).isDirectory()) {
      await symlink(sourceModules, join(destination, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    }
  } catch {
    // No dependencies are fine; the agent can inspect package manifests and
    // request/install what the task needs in its isolated copy.
  }
  try {
    execFileSync("git", ["init", "--quiet"], { cwd: destination, stdio: "ignore" });
    execFileSync("git", ["add", "-A"], { cwd: destination, stdio: "ignore" });
    execFileSync("git", ["-c", "user.name=Spyro Beta Agent", "-c", "user.email=agent@localhost", "commit", "--quiet", "-m", "Isolated project baseline"], { cwd: destination, stdio: "ignore" });
  } catch {
    // Git-based review is optional for projects without a usable Git install.
  }
  return destination;
}
