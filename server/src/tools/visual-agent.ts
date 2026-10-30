import { Tool } from "./types.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, readFileSync } from "node:fs";

const exec = promisify(execFile);

export const visualAgentTool: Tool = {
  name: "visual_agent",
  description:
    "Capture screenshots and compare before/after screenshots with ImageMagick. " +
    "Window capture depends on the operating system and installed desktop utilities.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["screenshot", "screenshot_window", "diff"],
        description: "What to do",
      },
      path: { type: "string", description: "Screenshot save path" },
      window: { type: "string", description: "Window title to capture" },
      before: { type: "string", description: "Before image path (for diff)" },
      after: { type: "string", description: "After image path (for diff)" },
    },
    required: ["action"],
  },
  async execute(args, _ctx) {
    const platform = process.platform;
    const action = String(args.action || "screenshot");

    switch (action) {
      case "screenshot": {
        const path = args.path || `/tmp/visual-${Date.now()}.png`;
        if (platform === "linux") {
          try {
            await exec("scrot", [path]);
          } catch {
            try {
              await exec("import", ["-window", "root", path]);
            } catch {
              return "Error: install scrot or imagemagick for screenshots";
            }
          }
        } else if (platform === "win32") {
          const script = `
            Add-Type -AssemblyName System.Windows.Forms
            Add-Type -AssemblyName System.Drawing
            $screen = [System.Windows.Forms.Screen]::PrimaryScreen
            $bitmap = New-Object System.Drawing.Bitmap($screen.Bounds.Width, $screen.Bounds.Height)
            $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
            $graphics.CopyFromScreen($screen.Bounds.Location, [System.Drawing.Point]::Empty, $screen.Bounds.Size)
            $bitmap.Save('${String(path).replace(/'/g, "''")}')
            $graphics.Dispose(); $bitmap.Dispose()
          `;
          await exec("powershell", ["-NoProfile", "-Command", script]);
        } else if (platform === "darwin") {
          await exec("screencapture", ["-x", path]);
        }
        if (existsSync(path)) {
          const buf = readFileSync(path);
          return `Screenshot saved to ${path} (${buf.length} bytes). Attach it to the conversation if you want the model to inspect it.`;
        }
        return `Error: screenshot not created at ${path}`;
      }

      case "screenshot_window": {
        if (!args.window) return "Error: window title required";
        const path = args.path || `/tmp/window-${Date.now()}.png`;
        if (platform === "linux") {
          try {
            await exec("import", ["-window", args.window, path]);
          } catch {
            return "Error: imagemagick 'import' not found";
          }
        } else if (platform === "darwin") {
          const escapedWindow = String(args.window).replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
          const { stdout } = await exec("osascript", ["-e", `tell app \"System Events\" to get id of window 1 of process \"${escapedWindow}\"`]);
          await exec("screencapture", ["-l", stdout.trim(), path]);
        } else {
          return "Error: window-specific capture is unsupported on Windows. Use the screenshot action instead.";
        }
        if (existsSync(path)) return `Window screenshot saved to ${path}`;
        return `Error: screenshot not created`;
      }

      case "diff": {
        if (!args.before || !args.after) return "Error: before and after paths required";
        if (!existsSync(args.before) || !existsSync(args.after)) return "Error: both images must exist";
        // Use ImageMagick compare if available
        try {
          const diffPath = `/tmp/diff-${Date.now()}.png`;
          try {
            await exec("compare", [args.before, args.after, diffPath]);
          } catch (err: any) {
            // ImageMagick exits with status 1 when pixels differ but still saves the diff.
            if (!existsSync(diffPath)) throw err;
          }
          return `Visual diff saved to ${diffPath}`;
        } catch {
          return "Error: ImageMagick 'compare' not found. Install imagemagick.";
        }
      }

      default:
        return `Unknown action: ${action}`;
    }
  },
};
