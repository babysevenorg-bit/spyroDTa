---
name: office-documents
description: Create polished Writer documents, spreadsheets, and presentations with real office structure and verified files
---

# Office Documents

Use this procedure when the user requests a document, spreadsheet, presentation, or structured office file.

## Choose the right format and tool
- Respect the named application and format. Use native office creation tools where available (`create_writer_document`, `create_spreadsheet`, `create_presentation`, or a format-specific tool); use `computer_use` when the request specifically requires visible interaction in an already-open app.
- Do not replace a requested ODT, DOCX, XLSX, PPTX, or PDF with a plain text file. If a native tool fails, diagnose or retry with a supported route and clearly state any genuine limitation.
- Use actual tables for tabular data, not rows of spaces or Markdown pipe syntax. Include useful headers, enough blank rows for forms, and readable column widths.

## Make it usable
- Give the document a clear title and hierarchy. Use consistent heading styles, spacing, page orientation, and table formatting appropriate to the content.
- Keep text concise and proofread it. Make forms easy to fill in and reports easy to scan. Avoid decorative elements that reduce legibility.
- For spreadsheets, use descriptive headers, suitable number/date formats, and formulas where calculations are requested. For presentations, keep one main point per slide and use readable text sizes.

## Verify
- Save under the requested name inside the requested workspace.
- Check that the file exists, has nonzero size, and is the expected format. If available, reopen or inspect key content and report the path and what was verified.
- When the user asks to see the work in the app, use visible app interaction and a fresh screenshot if supported; a generated file alone does not prove the app displayed it.
