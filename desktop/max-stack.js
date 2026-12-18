"use strict";
/**
 * Spyro Max is now Node-native inside the Spyro Studio server (no Python/uvx).
 * This stub keeps desktop startup compatible.
 */
async function startMaxStack() {
  return { available: true, runtime: "node", stop() {} };
}
function stopMaxStack() {}
module.exports = { startMaxStack, stopMaxStack };
