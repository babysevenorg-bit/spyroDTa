---
name: desktop-control
description: Plan and verify multi-step actions in visible desktop apps using Spyro's computer-use tools
---

# Desktop App Control

Use this procedure when a user asks you to interact with an app already open or to perform work in a desktop app.

## Before acting
- Use `computer_use` for GUI interaction. Never claim to have inspected the screen unless a screenshot result was actually returned.
- Check the available computer-use actions and their argument schema before calling them. Do not invent actions such as `list_windows` if the tool does not expose them.
- If the user names an app, focus or launch that app using supported actions. Confirm the target window from available screenshot/window information before sending input.
- Break the request into observable steps and keep the requested output, destination, and acceptance criteria in mind.

## During the task
- Send progress updates before long sequences and at meaningful milestones. Do not confuse a tool call being accepted with the requested work being completed.
- For typing, focus the intended editable area first, enter text in manageable chunks, and confirm that it appeared. For drawing, use continuous drag paths and set an appropriate color/brush if supported; a series of clicks is not a drawn line.
- For dialogs, wait for the UI to settle and inspect again before selecting controls. Avoid blind coordinate chains when screen layout can change.
- If an action fails, report the concrete failure, inspect the current state, and try an available recovery path. Do not repeat a failing sequence unchanged.

## Completion
- Save with the requested filename and location. Reopen or inspect the result when possible.
- Capture a fresh screenshot after the work, and verify the visible content rather than inferring success from a launched app.
- If the computer-use tool cannot access the display, input, clipboard, or window required, explain exactly which capability is missing and offer a usable alternative. Never claim success or describe unseen screen contents.
