# Video editing with OpenChatCut

Spyro can connect to OpenChatCut through MCP. OpenChatCut owns the editable timeline and render pipeline; Spyro supplies the chat agent and can play MP4/WebM files saved in the selected Spyro workspace.

## Connect OpenChatCut

1. Install and start OpenChatCut, then open the video project you want to edit.
2. Add this server to `~/.claude-free/mcp.json` (merge it into any existing `mcpServers` object):

   ```json
   {
     "mcpServers": {
       "openchatcut": {
         "type": "http",
        "url": "http://127.0.0.1:5199/api/external-mcp/mcp",
        "headers": {
          "x-openchatcut-mcp-client": "claude-code",
          "x-openchatcut-mcp-surface": "external"
        }
       }
     }
   }
   ```

3. Open Spyro's Video workspace and click **Connect / refresh**. In chat, run `/mcp` to see whether OpenChatCut connected and which tools it exposes.
4. In Spyro chat, attach an MP4/WebM (up to 25 MB) and describe the edit. A video request triggers an MCP reconnect attempt automatically. Spyro stages the source under `.spyro/video-inputs/`, asks for missing edit details, and uses OpenChatCut tools when connected. You can also ask Spyro to work on a project already open in OpenChatCut.
5. Review the proposed timeline changes in OpenChatCut. Export support depends on the tools exposed by the installed OpenChatCut release. If its external MCP does not expose export, export in OpenChatCut to the selected Spyro workspace; the MP4/WebM can then be played in chat.

Spyro's MCP client supports HTTP MCP servers. A video request attempts to reconnect when OpenChatCut is not currently connected, and the Video workspace has a manual **Connect / refresh** action. OpenChatCut itself must be installed and running; Spyro does not silently launch or bundle that separate editor. The connection is optional.

## Video results in chat

MP4 and WebM files in the selected workspace can be shown in chat with native playback controls, seeking, and a download link. Spyro attaches a verified workspace video when an OpenChatCut tool result names its path. The preview endpoint streams video and supports HTTP byte ranges, so seeking does not require loading the entire file into memory.

The preview endpoint remains confined to the selected workspace and configured extra directories. Keep OpenChatCut exports inside an approved folder; Spyro does not expose arbitrary paths from the editor process.

## Project boundary

OpenChatCut remains a separate editor process and owns its project format, timeline, history, and render pipeline. Spyro connects through MCP rather than importing editor code or keeping a second timeline state. Tool activity appears in Spyro chat while the agent works. OpenChatCut versions can expose different MCP operations; Spyro must not say the export is ready unless an export completed and a playable file is available. Current external MCP releases may require importing attached source media or exporting the final render in OpenChatCut itself.

OpenChatCut's open-source code is licensed under AGPL-3.0-or-later. Connecting to its MCP endpoint does not bundle that code into Spyro. Review the license before redistributing a combined product or modified OpenChatCut build. The source setup currently documents Node.js 24.x.
