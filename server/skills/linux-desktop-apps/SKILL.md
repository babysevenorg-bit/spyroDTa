---
name: linux-desktop-apps
description: Operate installed Linux desktop applications across office, drawing, browser, coding, and utility workflows
---

# Linux Desktop Applications

Use this when the user asks to work in an app on Linux, including Pop!_OS, Ubuntu, or another desktop distribution.

## Confirm the desktop and app
- Check that Spyro has a graphical session (`DISPLAY` or `WAYLAND_DISPLAY`) before trying screenshots or GUI control. Linux shell processes outside the logged-in desktop cannot see or operate that desktop.
- Check an app's executable with `command -v` and inspect visible windows with `computer_use` before launching a duplicate. Use the exact installed command; package formats and executable names vary.
- The current Linux mouse/keyboard route uses X11 tools such as `xdotool`. Under Wayland it generally controls XWayland windows only. Prefer Linux AT-SPI accessibility actions when available; if neither path reaches the target app, explain the session limitation instead of sending blind clicks.

## Match app families to workflows
- **LibreOffice Writer, Calc, Impress, Draw:** use the native office tool for supported file creation when visible GUI work is not required. For a live app task, open/focus the named module, use its normal menus and shortcuts, and verify both visible content and saved file.
- **GIMP, Krita, Inkscape, and other visual editors:** inspect canvas size, active tool, color, layers, and selection before editing. Use continuous drags for strokes, re-check brush settings after toolbar changes, and inspect the final image/vector at a useful zoom.
- **Browsers and web apps:** use the browser automation tool for web navigation when appropriate; use `computer_use` when the user specifically asks to interact with the visible browser window or verify a visible state.
- **Editors and IDEs:** use repository-aware coding tools to modify source when that is the requested result. Use the GUI for IDE-specific state such as extensions, project settings, or visible demonstrations.
- **File managers, terminals, and other utilities:** confirm the active window and target path before destructive or save operations. Recheck the resulting file or state.

## Interaction discipline
- Start with `list_windows` and `screenshot`, then focus the exact app window. After launching, wait and inspect again.
- On Linux, include the target `window` title on keyboard input so the tool can focus and confirm it. `type` requires this.
- For text entry, click or select the intended editor first, type in manageable chunks, and read back or screenshot the result. For a line or freehand path, use one `drag` with intermediate points and a realistic duration; clicks are not strokes.
- Save through the app when requested, then verify filename, format, nonzero size, and visible content. Do not report success from tool-call acceptance alone.
