---
name: windows-office
description: Complete visible Microsoft Word, Excel, PowerPoint, and Outlook tasks on Windows with careful focus and verification
---

# Windows Microsoft Office

Use this only when the current machine is Windows and the user asks for work in Microsoft Office or an Office app.

## Confirm the app and route
- Check `computer_use` window listings and a screenshot to confirm the actual app is open. Do not assume Microsoft Office is installed because the user mentioned Office.
- If the user wants a file but does not require live interaction, use the available native file generator where it matches: `create_spreadsheet` creates XLSX and `create_presentation` creates PPTX. These create files; they do not type visibly into Excel or PowerPoint.
- For a visible task in Word, Excel, PowerPoint, or Outlook, use `computer_use` on the actual Windows desktop. Do not use Linux commands, LibreOffice UNO instructions, or claim that generated files demonstrate GUI interaction.
- Spyro's current Windows GUI route is basic PowerShell mouse/keyboard input and screenshots. Linux AT-SPI semantic element paths are not supported on Windows. If focus, input, or screenshot fails, state the exact limitation and do not pretend to complete the task.

## Word
- Confirm the document editor has focus before typing. Use paragraphs and Word's built-in styles; use Insert Table or a supported table shortcut for actual tables instead of spacing text into columns.
- Save As to the requested workspace path and format. Inspect the title, body, layout, and saved filename after saving.

## Excel
- Confirm the active workbook and target sheet before editing. Use a header row, one record per row, and verify pasted/imported data lands in the expected columns.
- Use formulas only when asked or when needed for the requested calculation. Check representative formula results and save the workbook in the requested format.

## PowerPoint
- Organize slides around one main idea each. Use the app's layout and theme controls, keep text readable, and inspect slide thumbnails and full-slide views before saving.

## Outlook
- Distinguish drafting from sending. Compose and verify recipients, subject, and body; send only when the user clearly requested sending. Confirm the resulting sent/draft state in the app.

## Verify every task
- Focus the intended Office window before each keyboard sequence; after dialogs, inspect again because focus may have moved.
- Capture a fresh screenshot and verify the requested text, table, cell values, slide content, or message state. Verify saved files separately. Input events are not proof the app accepted the content.
