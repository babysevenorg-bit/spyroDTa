---
name: libreoffice-draw
description: Produce and edit clear vector layouts in LibreOffice Draw, including comparison reports and diagrams
---

# LibreOffice Draw

Use this for requests that explicitly target LibreOffice Draw or need a vector diagram, poster, flowchart, or visual report.

## Plan the page
- Identify the audience, purpose, page size/orientation, and the specific content that must appear.
- Establish visual hierarchy: clear title, section labels, aligned content, consistent spacing, high contrast, and a restrained palette. Keep text inside page bounds and prevent overlaps.
- For comparisons, use a true visual grid/table layout with aligned headers and cells. Keep each cell concise and make the categories easy to compare.

## Build with the right tool
- For a requested Draw report with a comparison table, use `create_draw_report` when available; supply a specific title, summary, column headings, and concise row content. Let the tool finish building all rows and saving before responding. Its progress stream marks when it is laying out the heading, filling rows, and saving; do not launch a separate GUI sequence after successful save unless the user asked for a screenshot or inspection.
- For other Draw work, use `computer_use` only with the controls and actions that the tool actually supports. Create shapes and text deliberately; a list of coordinate clicks does not make a line or polished layout.
- If the user asks for a diagram but does not require Draw, choose an editable vector format such as SVG when that better meets the need. If they explicitly require the app, honor that target.

## Show progress and verify
- Report when the page structure is laid out, each table row is filled, and the file is saved; do not go silent through a long sequence.
- Save to the requested location in an editable format when possible. Confirm file existence and size, then inspect or capture the finished page if the environment supports it.
- A saved file or screenshot alone is not proof that every requested element exists. Check the requested title, labels, and data before saying it is complete.
- Never substitute an unrelated `.txt` report when the user asked for a Draw artifact. Explain a real tool limitation and offer the closest editable visual result.
