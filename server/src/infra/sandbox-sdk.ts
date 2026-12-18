/** Browser helper served only by Spyro's localhost sandbox API. */
export const SPYRO_SANDBOX_WEB_SDK = `;(function (root) {
  var tag = document.currentScript;
  var scriptUrl = tag && tag.src ? tag.src : "";
  var endpoint = scriptUrl.replace(/\\/api\\/sandbox\\/sdk\\.js(?:\\?.*)?$/, "/api/sandbox/chat");
  function create(options) {
    options = options || {};
    if (!options.key) throw new Error("Pass your Spyro Web SDK key to create().");
    if (!endpoint || endpoint === scriptUrl) throw new Error("Load the SDK from Spyro Settings → Sandbox API to discover its local endpoint.");
    return {
      chat: async function (input) {
        input = input || {};
        var response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": "Bearer " + options.key },
          body: JSON.stringify({
            mode: input.mode || options.mode || "lite",
            instructions: input.instructions || options.instructions || "",
            messages: input.messages || (input.prompt ? [{ role: "user", content: input.prompt }] : [])
          }),
          signal: input.signal
        });
        var data = await response.json();
        if (!response.ok) throw new Error(data.error || "Spyro Sandbox request failed (" + response.status + ").");
        return data;
      }
    };
  }
  root.SpyroSandbox = { create: create };
})(window);\n`;
