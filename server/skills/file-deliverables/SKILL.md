---
name: file-deliverables
description: Create requested files in the right format and location, then verify the artifact before reporting completion
---

# File Deliverables

Use this whenever the user asks for a file, bundle, export, or saved output.

- Treat requested filename, format, and destination as requirements. Resolve relative destinations against the active workspace and keep outputs there unless the user specifies otherwise.
- Use the appropriate creation tool or application. For archives, verify the archive contents; for generated office files, verify format and nonzero size; for images, inspect dimensions and preview when available.
- After saving, check that the path exists and the output is nonempty. For important structured content, inspect the artifact itself rather than relying only on the tool's success message.
- For multiple outputs, list the primary deliverables clearly and link to workspace files where the interface supports it.
- Do not report success when the tool only opened an app, started a process, or captured a screenshot. State exactly what succeeded and what remains if any acceptance check failed.
