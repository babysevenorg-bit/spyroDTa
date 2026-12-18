import { likelyNeedsPty, likelyInteractiveTty } from "../src/tools/bash.js";
import { PtyManager } from "../src/infra/pty.js";

function assert(name: string, cond: boolean) {
  if (!cond) throw new Error(`FAIL: ${name}`);
  console.log(`OK  ${name}`);
}

async function main() {
  assert("normal command not pty", likelyNeedsPty('python3 -c "print(1)"') === null);
  assert("docker exec -it => pty", likelyNeedsPty("docker exec -it app bash") === "docker/podman exec -t");
  assert("ssh -t => pty", likelyNeedsPty("ssh -t host") === "ssh -t");
  assert("script => pty", likelyNeedsPty('script -qc "echo hi" /dev/null') === "tty wrapper");
  assert("interactive repl detected", likelyInteractiveTty("python3") === "interactive REPL");
  assert("vim detected", likelyInteractiveTty("vim") === "full-screen interactive program");
  assert("normal script not interactive", likelyInteractiveTty("python3 app.py") === null);
  assert("npm run dev not pty", likelyNeedsPty("npm run dev") === null);
  assert("git commit interactive", likelyNeedsPty("git commit") === "interactive git");

  const ptys = new PtyManager();
  const { session } = await ptys.start("smoke", process.cwd(), 80, 24);
  assert("pty started", !!session.id);
  ptys.write("smoke", "echo SMOKE_OK\n");
  let out = "";
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 100));
    const r = ptys.read("smoke", 0);
    out = r?.output || out;
    if (out.includes("SMOKE_OK")) break;
  }
  assert("pty output contains SMOKE_OK", out.includes("SMOKE_OK"));
  ptys.kill("smoke");
  const missing = ptys.read("nope", 0);
  assert("missing session returns null", missing === null);
  console.log("PTY smoke test passed");
}

main().catch((e) => { console.error(e); process.exit(1); });
