import { Tool } from "./types.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";

const exec = promisify(execFile);
export const SCREENSHOT_IMAGE_MARKER = "\n[[SPYRO_SCREENSHOT_IMAGE:PNG_BASE64:";

export const computerUseTool: Tool = {
  name: "computer_use",
  description:
    "General-purpose desktop GUI control for many visible applications: inspect windows, take screenshots, click, double/right-click, drag, type, use key combinations, and scroll. Coverage depends on the app exposing accessibility controls or the desktop session allowing input and screenshots; it cannot guarantee control of every application. " +
    "Uses Windows desktop input, macOS Accessibility, and Linux X11 tools. On Linux Wayland, semantic AT-SPI controls can work where exposed; xdotool only reaches XWayland windows, not native Wayland windows. " +
    "Use this to test desktop apps, verify UI, and automate GUI workflows. Linux drag strokes are resampled into a smooth path and use duration_ms to control how long the button stays down. On Linux, use accessibility_tree to inspect semantic controls, then accessibility_action or accessibility_set_text when available; use accessibility_read_text to verify text. For keyboard input, pass the target window title in `window` to focus it first. After actions, capture a fresh screenshot; sent input is not proof of success.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["screenshot", "click", "double_click", "right_click", "drag", "type", "scroll", "get_text", "list_windows", "focus_window", "key_press", "hotkey", "wait", "accessibility_tree", "accessibility_action", "accessibility_set_text", "accessibility_read_text"],
        description: "What to do",
      },
      x: { type: "number", description: "X coordinate" },
      y: { type: "number", description: "Y coordinate" },
      end_x: { type: "number", description: "Drag destination X coordinate" },
      end_y: { type: "number", description: "Drag destination Y coordinate" },
      points: { type: "array", items: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"] }, description: "Optional intermediate coordinates for a smooth drag or stroke" },
      button: { type: "string", enum: ["left", "middle", "right"], description: "Mouse button for click or drag" },
      duration_ms: { type: "number", description: "For drag, stroke duration in milliseconds (default 1000; max 10000). For wait, delay in milliseconds (max 10000)." },
      text: { type: "string", description: "Text to type" },
      key: { type: "string", description: "Key to press (Enter, Tab, Escape, etc.)" },
      window: { type: "string", description: "Optional target window title to focus before sending keyboard or mouse input; for example, LibreOffice Writer" },
      element: { type: "string", description: "Accessible element path returned by accessibility_tree, such as 0.2.1" },
      accessible_action: { type: "string", description: "Accessible action name from accessibility_tree, such as click or press" },
      path: { type: "string", description: "Screenshot save path" },
    },
    required: ["action"],
  },
  async execute(args, _ctx) {
    const platform = process.platform;
    const action = String(args.action || "screenshot");

    let result: string;
    if (action.startsWith("accessibility_")) {
      result = platform === "linux"
        ? await linuxAccessibilityUse(action, args)
        : "Error: semantic accessibility controls are currently supported on Linux sessions with AT-SPI; use the standard desktop controls on this platform.";
    } else if (platform === "linux") result = await linuxComputerUse(action, args);
    else if (platform === "win32") result = await windowsComputerUse(action, args);
    else if (platform === "darwin") result = await macComputerUse(action, args);
    else result = `Unsupported platform: ${platform}`;
    if (action !== "screenshot" || !result.startsWith("Screenshot saved to ")) return result;
    const path = result.slice("Screenshot saved to ".length).split(" (")[0];
    try {
      const screenshot = readFileSync(path);
      if (screenshot.length > 6 * 1024 * 1024) return `${result} (too large to send to the model; maximum 6 MB)`;
      return `${result}${SCREENSHOT_IMAGE_MARKER}${screenshot.toString("base64")}]]`;
    } catch {
      return result;
    }
  },
};

const LINUX_ATSPI_SCRIPT = String.raw`
import base64, json, sys, traceback
try:
    import gi
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi
    args = json.loads(base64.b64decode(sys.argv[1]).decode('utf-8'))
    Atspi.init()
    desktop = Atspi.get_desktop(0)

    def child(obj, i):
        try: return obj.get_child_at_index(i)
        except Exception: return None
    def role(obj):
        try: return obj.get_role_name() or 'unknown'
        except Exception: return 'unknown'
    def name(obj):
        try: return obj.get_name() or ''
        except Exception: return ''
    def find_window(title):
        if not title: return None
        pending = [desktop]
        seen = 0
        while pending and seen < 5000:
            obj = pending.pop(0); seen += 1
            r = role(obj); n = name(obj)
            if r in ('frame', 'window', 'dialog') and title.casefold() in n.casefold(): return obj
            try: count = min(obj.get_child_count(), 500)
            except Exception: count = 0
            for i in range(count):
                c = child(obj, i)
                if c is not None: pending.append(c)
        return None
    def text_of(obj):
        try:
            iface = obj.get_text_iface()
            if iface is None: return ''
            count = min(iface.get_character_count(), 4000)
            return iface.get_text(0, count) if count else ''
        except Exception: return ''
    def state_names(obj):
        ss = obj.get_state_set(); out = []
        for enum_name in ('FOCUSED','ACTIVE','VISIBLE','SHOWING','ENABLED','EDITABLE','SELECTABLE'):
            try:
                state = getattr(Atspi.StateType, enum_name)
                if ss.contains(state): out.append(enum_name.lower())
            except Exception: pass
        return out
    def describe(obj, path):
        try: n_actions = min(obj.get_n_actions(), 12)
        except Exception: n_actions = 0
        actions = []
        for i in range(n_actions):
            try: actions.append(obj.get_action_name(i))
            except Exception: pass
        try: editable = bool(obj.is_editable_text())
        except Exception: editable = False
        try: count = min(obj.get_child_count(), 1000)
        except Exception: count = 0
        return {'path':path,'role':role(obj),'name':name(obj),'states':state_names(obj),'actions':actions,'editable':editable,'text':text_of(obj)[:1500],'children':count}
    def resolve_path(root, path):
        obj = root
        if not path: return obj
        for segment in str(path).split('.'):
            if not segment.isdigit(): raise ValueError('element path must contain dot-separated child indexes')
            obj = child(obj, int(segment))
            if obj is None: raise ValueError('element path does not exist in the current accessibility tree')
        return obj

    action = args.get('action')
    title = str(args.get('window') or '')
    root = find_window(title) if title else desktop
    if title and root is None: raise RuntimeError("no accessible window matches '" + title + "'")
    if action == 'accessibility_tree':
        rows = []; pending = [(root, '', 0)]; limit = 250; max_depth = 6
        while pending and len(rows) < limit:
            obj, path, depth = pending.pop(0)
            rows.append(describe(obj, path or 'root'))
            if depth >= max_depth: continue
            try: count = min(obj.get_child_count(), 1000)
            except Exception: count = 0
            for i in range(count):
                c = child(obj, i)
                if c is not None: pending.append((c, str(i) if not path else path + '.' + str(i), depth + 1))
        print(json.dumps({'window':title or None,'elements':rows,'truncated':bool(pending)},ensure_ascii=False))
    elif action in ('accessibility_action','accessibility_set_text','accessibility_read_text'):
        if not title: raise ValueError('window title is required; call accessibility_tree for that window first')
        obj = resolve_path(root, args.get('element',''))
        if action == 'accessibility_action':
            wanted = str(args.get('accessible_action') or '').casefold()
            if not wanted: raise ValueError('accessible_action is required')
            matches = []
            for i in range(obj.get_n_actions()):
                an = obj.get_action_name(i)
                if an and an.casefold() == wanted: matches.append(i)
            if not matches: raise ValueError('element does not expose action ' + repr(wanted))
            if not obj.do_action(matches[0]): raise RuntimeError('the accessibility action was rejected by the application')
            print(json.dumps({'ok':True,'action':wanted,'element':describe(obj,args.get('element',''))},ensure_ascii=False))
        elif action == 'accessibility_set_text':
            if not obj.is_editable_text(): raise ValueError('selected element does not support editable text')
            if not obj.set_text_contents(str(args.get('text') or '')): raise RuntimeError('application rejected the text update')
            print(json.dumps({'ok':True,'element':describe(obj,args.get('element',''))},ensure_ascii=False))
        else:
            print(json.dumps(describe(obj,args.get('element','')),ensure_ascii=False))
    else: raise ValueError('unknown accessibility action')
except Exception as e:
    print('Error: AT-SPI ' + str(e), file=sys.stderr)
    sys.exit(2)
`;

async function linuxAccessibilityUse(action: string, args: any): Promise<string> {
  try {
    const payload = Buffer.from(JSON.stringify({ ...args, action })).toString("base64");
    const { stdout } = await exec("python3", ["-c", LINUX_ATSPI_SCRIPT, payload], { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 });
    return stdout.trim() || "Error: AT-SPI returned no accessibility data.";
  } catch (err: any) {
    const detail = String(err?.stderr || err?.message || err).trim();
    if (err?.code === "ENOENT") return "Error: python3 is not installed; AT-SPI semantic controls are unavailable.";
    if (/No module named ['\"]?gi|Namespace Atspi not available/i.test(detail)) return "Error: AT-SPI bindings are missing. Install the system packages python3-gi and gir1.2-atspi-2.0, then restart Spyro.";
    if (/AT-SPI|accessibility bus|org\.a11y/i.test(detail)) return `${detail}\nEnable the desktop accessibility bus or use computer_use screenshot and keyboard controls instead.`;
    return detail || "Error: AT-SPI operation failed.";
  }
}

async function linuxComputerUse(action: string, args: any): Promise<string> {
  const button = ({ left: "1", middle: "2", right: "3" } as Record<string, string>)[args.button] || "1";
  const point = (value: unknown) => Number.isFinite(Number(value)) ? String(Math.round(Number(value))) : "0";
  const hasDisplay = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  if (["screenshot", "list_windows", "focus_window"].includes(action) && !hasDisplay) {
    return "Error: no graphical desktop display is available to Spyro in this session. Run Spyro inside your Linux desktop session (X11/Wayland), then retry.";
  }
  if (["click", "double_click", "right_click", "drag", "type", "key_press", "hotkey"].includes(action)) {
    if (action === "type" && !args.window) {
      return "Error: typing requires a target window title on Linux. Set window to the visible application's title so Spyro cannot type into the wrong app.";
    }
    if (args.window) {
      try {
        const active = await activateLinuxWindow(String(args.window));
        if (!active.ok) return active.error;
      } catch (err: any) {
        if (err?.code === "ENOENT") return "Error: xdotool is not installed, so Spyro cannot focus Linux windows or send keyboard input yet.";
        return `Error: could not focus the requested window '${args.window}'. Check that it is open and visible.`;
      }
    }
    try {
      const focused = await exec("xdotool", ["getactivewindow", "getwindowname"]);
      if (!focused.stdout.trim()) return "Error: no focused application window. Open and focus the target app before sending mouse or keyboard input.";
    } catch (err: any) {
      if (err?.code === "ENOENT") return "Error: xdotool is not installed, so Spyro cannot control Linux mouse/keyboard input yet.";
      return "Error: no focused application window could be detected. Open and focus the target app before continuing.";
    }
  }
  switch (action) {
    case "screenshot": {
      const path = args.path || `/tmp/screenshot-${Date.now()}.png`;
      try {
        await exec("scrot", [path]);
        return `Screenshot saved to ${path}`;
      } catch {
        try {
          await exec("gnome-screenshot", ["-f", path]);
          return `Screenshot saved to ${path}`;
        } catch {
          try {
            await exec("import", ["-window", "root", path]);
            return `Screenshot saved to ${path}`;
          } catch {
            return hasDisplay
              ? "Error: screenshot capture failed in the active desktop session. Check desktop permissions and that the session's screenshot utility is working."
              : "Error: no graphical desktop display is available to Spyro in this session. Run Spyro inside your Linux desktop session (X11/Wayland), then retry.";
          }
        }
      }
    }
    case "click": {
      if (args.x === undefined || args.y === undefined) return "Error: x and y required";
      try {
        await exec("xdotool", ["mousemove", point(args.x), point(args.y), "click", button]);
        return `Mouse click sent at (${args.x}, ${args.y}); this confirms input was sent, not that the application responded. Inspect a fresh screenshot before reporting success.`;
      } catch {
        return "Error: xdotool not found. Install with: sudo apt install xdotool";
      }
    }
    case "double_click":
    case "right_click": {
      if (args.x === undefined || args.y === undefined) return "Error: x and y required";
      try {
        const mouseButton = action === "right_click" ? "3" : button;
        await exec("xdotool", ["mousemove", point(args.x), point(args.y), "click", "--repeat", action === "double_click" ? "2" : "1", "--delay", "80", mouseButton]);
        return `${action === "double_click" ? "Double-click" : "Right-click"} input sent at (${point(args.x)}, ${point(args.y)}); verify the application response with a screenshot.`;
      } catch { return "Error: xdotool not found."; }
    }
    case "drag": {
      if ([args.x, args.y, args.end_x, args.end_y].some((v) => !Number.isFinite(Number(v)))) return "Error: drag requires x, y, end_x, and end_y coordinates";
      const points = Array.isArray(args.points) ? args.points.slice(0, 100) : [];
      if (points.some((p: any) => !Number.isFinite(Number(p?.x)) || !Number.isFinite(Number(p?.y)))) return "Error: every intermediate drag point needs finite x and y coordinates.";
      const anchors = [[Number(args.x), Number(args.y)], ...points.map((p: any) => [Number(p.x), Number(p.y)]), [Number(args.end_x), Number(args.end_y)]];
      const segmentSteps = anchors.slice(1).map((p, i) => Math.max(1, Math.ceil(Math.hypot(p[0] - anchors[i][0], p[1] - anchors[i][1]) / 4)));
      const rawSteps = segmentSteps.reduce((sum, n) => sum + n, 0);
      const scale = rawSteps > 400 ? 400 / rawSteps : 1;
      const path: [number, number][] = [];
      for (let i = 1; i < anchors.length; i++) {
        const from = anchors[i - 1];
        const to = anchors[i];
        const steps = Math.max(1, Math.floor(segmentSteps[i - 1] * scale));
        for (let step = 1; step <= steps; step++) {
          const t = step / steps;
          path.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]);
        }
      }
      const duration = Math.max(150, Math.min(10_000, Number(args.duration_ms) || 1000));
      const pause = (duration / Math.max(1, path.length) / 1000).toFixed(4);
      try {
        const command = ["mousemove", "--sync", point(args.x), point(args.y), "mousedown", button];
        for (const [x, y] of path) command.push("mousemove", "--sync", point(x), point(y), "sleep", pause);
        command.push("mouseup", button);
        await exec("xdotool", command, { timeout: duration + 10_000 });
        return `Smooth drag stroke sent through ${path.length} interpolated points over about ${duration} ms; inspect a fresh screenshot before reporting that the drawing appeared.`;
      } catch {
        try { await exec("xdotool", ["mouseup", button]); } catch { /* best effort release */ }
        return "Error: drag failed. Ensure xdotool is installed and the target window is an X11/XWayland window in an accessible desktop session.";
      }
    }
    case "hotkey": {
      if (!args.text) return "Error: text must contain key names separated by + (for example Ctrl+S)";
      const keys = String(args.text).split("+").map((key: string) => key.trim()).filter(Boolean);
      if (!keys.length || keys.some((key: string) => !/^[\\w-]+$/.test(key))) return "Error: invalid hotkey";
      const normalized = keys.map((key: string) => ({ ctrl: "ctrl", control: "ctrl", alt: "alt", shift: "shift", super: "super", cmd: "super" } as Record<string, string>)[key.toLowerCase()] || key);
      try { await exec("xdotool", ["key", "--clearmodifiers", normalized.join("+")]); return `Pressed ${keys.join("+")}`; }
      catch { return "Error: xdotool not found."; }
    }
    case "wait": {
      const ms = Math.max(0, Math.min(10_000, Number(args.duration_ms) || 500));
      await new Promise((resolve) => setTimeout(resolve, ms));
      return `Waited ${ms} ms`;
    }
    case "type": {
      if (!args.text) return "Error: text required";
      try {
        await exec("xdotool", ["type", "--clearmodifiers", args.text]);
        return `Keyboard typing input sent (${String(args.text).length} characters); this confirms input was sent, not that the application accepted it. Inspect a fresh screenshot before reporting success.`;
      } catch {
        return "Error: xdotool not found.";
      }
    }
    case "key_press": {
      if (!args.key) return "Error: key required";
      try {
        await exec("xdotool", ["key", args.key]);
        return `Pressed: ${args.key}`;
      } catch {
        return "Error: xdotool not found.";
      }
    }
    case "scroll": {
      const amount = args.y || 3;
      try {
        await exec("xdotool", ["click", amount > 0 ? "5" : "4"]);
        return `Scrolled ${amount}`;
      } catch {
        return "Error: xdotool not found.";
      }
    }
    case "list_windows": {
      try {
        const r = await exec("wmctrl", ["-l"]);
        return r.stdout.trim() || "(no windows)";
      } catch {
        try {
          const r = await exec("xdotool", ["search", "--name", "", "getwindowname"]);
          return r.stdout.trim() || "(no windows)";
        } catch {
          return "Error: wmctrl or xdotool not found.";
        }
      }
    }
    case "focus_window": {
      if (!args.window) return "Error: window title required";
      try {
        const active = await activateLinuxWindow(String(args.window));
        return active.ok ? `Focused window ${active.windowId}: ${active.title}` : active.error;
      } catch (err: any) {
        return err?.code === "ENOENT" ? "Error: xdotool is not installed." : `Error: could not focus window '${args.window}'.`;
      }
    }
    case "get_text": {
      try {
        const r = await exec("xclip", ["-o", "-selection", "clipboard"]);
        return r.stdout.trim() || "(empty clipboard)";
      } catch {
        return "Error: xclip not found.";
      }
    }
    default:
      return `Unknown action: ${action}`;
  }
}

async function activateLinuxWindow(title: string): Promise<{ ok: true; windowId: string; title: string } | { ok: false; error: string }> {
  const matches = await exec("xdotool", ["search", "--onlyvisible", "--name", title]);
  const windowId = matches.stdout.trim().split(/\s+/)[0];
  if (!windowId) return { ok: false, error: `Error: no visible window matches '${title}'.` };
  await exec("xdotool", ["windowactivate", "--sync", windowId]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const active = await exec("xdotool", ["getactivewindow", "getwindowname"]);
  const activeTitle = active.stdout.trim();
  if (!activeTitle.toLowerCase().includes(title.toLowerCase())) {
    return { ok: false, error: `Error: requested '${title}', but the active window is '${activeTitle || "unknown"}'.` };
  }
  return { ok: true, windowId, title: activeTitle };
}

async function windowsComputerUse(action: string, args: any): Promise<string> {
  // PowerShell-based UI Automation
  const ps = (script: string) => exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", script]);
  const coord = (value: unknown) => Number.isFinite(Number(value)) ? String(Math.round(Number(value))) : "0";

  if (action === "wait") {
    const ms = Math.max(0, Math.min(10_000, Number(args.duration_ms) || 500));
    await new Promise((resolve) => setTimeout(resolve, ms));
    return `Waited ${ms} ms`;
  }
  if (["click", "double_click", "right_click", "drag"].includes(action)) {
    if (args.x === undefined || args.y === undefined) return "Error: x and y required";
    if (action === "drag" && (args.end_x === undefined || args.end_y === undefined)) return "Error: drag requires end_x and end_y";
    const mouseButton = action === "right_click" ? "right" : args.button || "left";
    const down = mouseButton === "right" ? "0x08" : mouseButton === "middle" ? "0x20" : "0x02";
    const up = mouseButton === "right" ? "0x10" : mouseButton === "middle" ? "0x40" : "0x04";
    const points = action === "drag" && Array.isArray(args.points) ? args.points.slice(0, 100) : [];
    const coords = [[args.x, args.y], ...points.map((p: any) => [p.x, p.y]), ...(action === "drag" ? [[args.end_x, args.end_y]] : [])]
      .map(([x, y]) => `[System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${coord(x)}, ${coord(y)})`);
    const count = action === "double_click" ? 2 : 1;
    const script = `
      Add-Type -AssemblyName System.Windows.Forms
      Add-Type -AssemblyName System.Drawing
      $mouse = Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint data, UIntPtr extra);' -Name Mouse -Namespace Win32 -PassThru
      ${coords[0]}
      ${action === "drag" ? `$mouse::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero);` : ""}
      ${coords.slice(1).join("\n      ")}
      ${action === "drag" ? `$mouse::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero);` : Array.from({length: count}, () => `$mouse::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero); $mouse::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 80`).join("\n      ")}
    `;
    try { await ps(script); return `${action} completed`; }
    catch (e: any) { return `Error: ${e.message}`; }
  }
  if (action === "hotkey") {
    if (!args.text) return "Error: provide a key combination such as Ctrl+S";
    const key = String(args.text).split("+").map((part: string) => ({ Ctrl: "^", Control: "^", Alt: "%", Shift: "+", Win: "#" } as Record<string, string>)[part.trim()] ?? part.trim()).join("");
    if (!/^[\w^%+#{}]+$/.test(key)) return "Error: invalid hotkey";
    try { await ps(`$wshell = New-Object -ComObject WScript.Shell; $wshell.SendKeys('${key}')`); return `Pressed ${args.text}`; }
    catch (e: any) { return `Error: ${e.message}`; }
  }

  switch (action) {
    case "screenshot": {
      const path = args.path || `C:\\temp\\screenshot-${Date.now()}.png`;
      const script = `
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -AssemblyName System.Drawing
        $screen = [System.Windows.Forms.Screen]::PrimaryScreen
        $bitmap = New-Object System.Drawing.Bitmap($screen.Bounds.Width, $screen.Bounds.Height)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $graphics.CopyFromScreen($screen.Bounds.Location, [System.Drawing.Point]::Empty, $screen.Bounds.Size)
        $bitmap.Save('${path.replace(/\\/g, "\\\\")}')
        $graphics.Dispose()
        $bitmap.Dispose()
        Write-Output "saved"
      `;
      try {
        await ps(script);
        return `Screenshot saved to ${path}`;
      } catch (e: any) {
        return `Error: ${e.message}`;
      }
    }
    case "click": {
      if (args.x === undefined || args.y === undefined) return "Error: x and y required";
      const script = `
        Add-Type -AssemblyName System.Windows.Forms
        [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${args.x}, ${args.y})
        $mouse = Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint cButtons, uint dwExtraInfo);' -Name Mouse -Namespace Win32 -PassThru
        $mouse::mouse_event(0x02, 0, 0, 0, 0)
        $mouse::mouse_event(0x04, 0, 0, 0, 0)
      `;
      try {
        await ps(script);
        return `Clicked at (${args.x}, ${args.y})`;
      } catch (e: any) {
        return `Error: ${e.message}`;
      }
    }
    case "type": {
      if (!args.text) return "Error: text required";
      const script = `
        $wshell = New-Object -ComObject WScript.Shell
        $wshell.SendKeys('${args.text.replace(/'/g, "''")}')
      `;
      try {
        await ps(script);
        return `Keyboard typing input sent (${String(args.text).length} characters); this confirms input was sent, not that the application accepted it. Inspect a fresh screenshot before reporting success.`;
      } catch (e: any) {
        return `Error: ${e.message}`;
      }
    }
    case "key_press": {
      if (!args.key) return "Error: key required";
      const keyMap: Record<string, string> = {
        Enter: "{ENTER}", Tab: "{TAB}", Escape: "{ESC}", Backspace: "{BACKSPACE}",
        Delete: "{DELETE}", Up: "{UP}", Down: "{DOWN}", Left: "{LEFT}", Right: "{RIGHT}",
      };
      const key = keyMap[args.key] || args.key;
      const script = `
        $wshell = New-Object -ComObject WScript.Shell
        $wshell.SendKeys('${key}')
      `;
      try {
        await ps(script);
        return `Pressed: ${args.key}`;
      } catch (e: any) {
        return `Error: ${e.message}`;
      }
    }
    case "list_windows": {
      const script = `Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object -ExpandProperty MainWindowTitle`;
      try {
        const r = await ps(script);
        return r.stdout.trim() || "(no windows)";
      } catch (e: any) {
        return `Error: ${e.message}`;
      }
    }
    case "focus_window": {
      if (!args.window) return "Error: window title required";
      const script = `
        $wshell = New-Object -ComObject WScript.Shell
        $wshell.AppActivate('${args.window.replace(/'/g, "''")}')
      `;
      try {
        await ps(script);
        return `Focused: ${args.window}`;
      } catch (e: any) {
        return `Error: ${e.message}`;
      }
    }
    default:
      return `Unknown action: ${action}`;
  }
}

async function macComputerUse(action: string, args: any): Promise<string> {
  const osascript = (script: string) => exec("osascript", ["-e", script]);
  const coord = (value: unknown) => Number.isFinite(Number(value)) ? String(Math.round(Number(value))) : "0";
  if (action === "wait") {
    const ms = Math.max(0, Math.min(10_000, Number(args.duration_ms) || 500));
    await new Promise((resolve) => setTimeout(resolve, ms));
    return `Waited ${ms} ms`;
  }
  if (["double_click", "right_click", "drag"].includes(action)) {
    if (args.x === undefined || args.y === undefined) return "Error: x and y required";
    const point = `${coord(args.x)},${coord(args.y)}`;
    const points = action === "drag" && Array.isArray(args.points) ? args.points.slice(0, 100) : [];
    if (action === "drag" && (args.end_x === undefined || args.end_y === undefined)) return "Error: drag requires end_x and end_y";
    const path = [point, ...points.map((p: any) => `${coord(p.x)},${coord(p.y)}`), ...(action === "drag" ? [`${coord(args.end_x)},${coord(args.end_y)}`] : [])];
    try {
      if (action === "drag") {
        await exec("cliclick", [`dd:${path[0]}`, ...path.slice(1).map((p) => `dm:${p}`), "du"]);
      } else {
        await exec("cliclick", [`${action === "right_click" ? "rc" : "dc"}:${point}`]);
      }
      return `${action} completed`;
    } catch { return "Error: install cliclick and grant Accessibility permission to control desktop mouse gestures."; }
  }
  if (action === "hotkey") {
    if (!args.text) return "Error: provide a key combination such as Cmd+S";
    const parts = String(args.text).split("+").map((part: string) => part.trim());
    const key = parts.pop()?.toLowerCase();
    const modifiers = parts.map((part: string) => ({ cmd: "command down", command: "command down", ctrl: "control down", control: "control down", alt: "option down", option: "option down", shift: "shift down" } as Record<string, string>)[part.toLowerCase()]).filter(Boolean);
    if (!key || !/^[a-z0-9]$/.test(key) || parts.length !== modifiers.length) return "Error: invalid hotkey";
    try { await osascript(`tell application "System Events" to keystroke "${key}"${modifiers.length ? ` using {${modifiers.join(", ")}}` : ""}`); return `Pressed ${args.text}`; }
    catch (e: any) { return `Error: ${e.message}. (Accessibility permission required)`; }
  }

  switch (action) {
    case "screenshot": {
      const path = args.path || `/tmp/screenshot-${Date.now()}.png`;
      try {
        await exec("screencapture", ["-x", path]);
        return `Screenshot saved to ${path}`;
      } catch (e: any) {
        return `Error: ${e.message}`;
      }
    }
    case "click": {
      if (args.x === undefined || args.y === undefined) return "Error: x and y required";
      const script = `tell application "System Events" to click at {${args.x}, ${args.y}}`;
      try {
        await osascript(script);
        return `Clicked at (${args.x}, ${args.y})`;
      } catch (e: any) {
        return `Error: ${e.message}. (Accessibility permission required)`;
      }
    }
    case "type": {
      if (!args.text) return "Error: text required";
      const script = `tell application "System Events" to keystroke "${args.text.replace(/"/g, '\\"')}"`;
      try {
        await osascript(script);
        return `Keyboard typing input sent (${String(args.text).length} characters); this confirms input was sent, not that the application accepted it. Inspect a fresh screenshot before reporting success.`;
      } catch (e: any) {
        return `Error: ${e.message}. (Accessibility permission required)`;
      }
    }
    case "key_press": {
      if (!args.key) return "Error: key required";
      const keyMap: Record<string, string> = {
        Enter: "return", Tab: "tab", Escape: "escape", Backspace: "delete",
        Up: "up arrow", Down: "down arrow", Left: "left arrow", Right: "right arrow",
      };
      const key = keyMap[args.key] || args.key.toLowerCase();
      try {
        await osascript(`tell application "System Events" to keystroke "${key}"`);
        return `Pressed: ${args.key}`;
      } catch (e: any) {
        return `Error: ${e.message}. (Accessibility permission required)`;
      }
    }
    case "list_windows": {
      const script = `tell application "System Events" to get name of every process whose visible is true`;
      try {
        const r = await osascript(script);
        return r.stdout.trim() || "(no windows)";
      } catch (e: any) {
        return `Error: ${e.message}`;
      }
    }
    case "focus_window": {
      if (!args.window) return "Error: window required";
      const script = `tell application "${args.window}" to activate`;
      try {
        await osascript(script);
        return `Focused: ${args.window}`;
      } catch (e: any) {
        return `Error: ${e.message}`;
      }
    }
    default:
      return `Unknown action: ${action}`;
  }
}
