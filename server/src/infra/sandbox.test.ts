import assert from "node:assert/strict";
import test from "node:test";
import { buildBwrapArgs } from "./sandbox.js";

test("bubblewrap arguments do not recursively execute the bubblewrap binary", () => {
  const args = buildBwrapArgs("/workspace", "printf ok", { allowNetwork: false });

  assert.equal(args[0], "--ro-bind");
  assert.equal(args.includes("/usr/bin/bwrap"), false);
  assert.deepEqual(args.slice(-4), ["--", "/bin/bash", "-lc", "printf ok"]);
});
