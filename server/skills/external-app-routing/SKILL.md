---
name: external-app-routing
description: Choose between native file tools, shell launch, browser automation, and visible GUI control for external applications
---

# External App Routing

Use this when a user asks Spyro to open, inspect, control, or create work in an application outside Spyro.

## Choose the right route
- First determine whether the request is about operating the visible app, or only creating a file that the app can open. If the user says “in Word/LibreOffice” or asks to watch the app work, use visible GUI interaction and confirm the app window.
- Prefer a dedicated native tool for a file deliverable when the user has not required visible app interaction. Current examples include `create_writer_document` (Linux LibreOffice Writer/ODT), `create_draw_report` (Linux LibreOffice Draw/ODG), `create_spreadsheet` (XLSX), and `create_presentation` (PPTX).
- Use `computer_use` for visible desktop interaction. Use a browser tool for browser tasks only when it fits the requested behavior; headless browser automation is not proof of visible desktop interaction.
- Use shell commands to check whether an application is installed or launch it, not as a substitute for showing GUI work when the user explicitly asked for the app.

## Discover and launch
- Check the current platform and display session before choosing commands. On Linux, use `command -v` for an app's executable and launch its normal command only if installed. Common examples include `libreoffice --writer`, `libreoffice --calc`, `libreoffice --impress`, `libreoffice --draw`, `gimp`, `inkscape`, `krita`, `code`, and `firefox`; executable names vary by distribution and package source.
- On Windows, check the actual app/window state and use its installed application or file association. Do not issue Linux commands or assume Microsoft Office is installed.
- List windows and capture a fresh screenshot after launch. Focus the exact target before keyboard input; pass the title as the `window` argument where required.
- If the app is missing, the desktop is inaccessible, or the window cannot be focused, report the exact blocker and offer an equivalent file-based route only when it still meets the user's request.

## Work and verify
- Translate the request into small visible operations. Inspect before acting, after any dialog or mode change, and after the final edit.
- Prefer semantic accessibility controls when the app exposes them. Otherwise use screenshot-informed clicks and keyboard shortcuts; coordinates are valid only for the current screen layout.
- Verify the visible result and any saved artifact independently. A launched process, successful input call, or screenshot of an empty window is not task completion.
- Do not claim universal support for all installed applications. A GUI may be controllable while a specific control, protected dialog, elevated app, remote desktop, or Wayland native window remains inaccessible.
