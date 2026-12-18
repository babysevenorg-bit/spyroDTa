import assert from "node:assert/strict";
import { normalizeBuilderTools } from "./builder-bridge.js";

const nested = normalizeBuilderTools([{
  type: "function",
  function: {
    name: "write",
    description: "Write a file",
    parameters: { type: "object", properties: { path: { type: "string" } } },
  },
}]);
assert.equal(nested.length, 1);
assert.equal(nested[0].name, "write");
assert.equal(nested[0].description, "Write a file");
assert.deepEqual(nested[0].parameters, { type: "object", properties: { path: { type: "string" } } });

const anthropic = normalizeBuilderTools([{
  name: "read",
  description: "Read a file",
  input_schema: { type: "object", properties: { path: { type: "string" } } },
}]);
assert.equal(anthropic[0].name, "read");
assert.deepEqual(anthropic[0].parameters, { type: "object", properties: { path: { type: "string" } } });

assert.deepEqual(normalizeBuilderTools([{ function: { name: "" } }, null]), []);
console.log("Builder tool-bridge checks passed");
