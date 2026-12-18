---
name: google-labs-code
description: Reference for Google Labs Code experiments (Jules, Stitch, Stitch Loop, Antigravity etc.) and how to evaluate/integrate them into Spyro workflows. Use when the user asks about Google Labs Code, Stitch/Jules/agent coding experiments, or wants to track/use these tools.
---

# Google Labs Code (Experiments)

Google Labs "Code" area (https://labs.google/code) hosts experimental AI developer/product tools. These are products/experiments, not a single library to install.

## When to use
- User asks what Google Labs Code / Jules / Stitch / Stitch Loop is.
- Evaluate whether a Labs experiment fits a Spyro workflow.
- Track experiment availability, access, and integration points.

## Notable experiments (evolving)
- **Jules** — async coding agent that works on tasks/PRs (GitHub-integrated workflow).
- **Stitch** — UI/design-to-code/product prototype experiments (Google Labs).
- **Stitch Loop** — long-running product agent concept (connects codebase + live metrics to iterate post-launch). Announced on Google blog.
- **Antigravity / other Labs tools** — appear over time; verify current status on labs.google/code.

Availability, naming, and access change frequently. Confirm on the official page before giving setup steps.

## How to evaluate for Spyro
1. **What problem?** code generation, PR automation, UI prototyping, post-launch iteration.
2. **Access model:** waitlist, API, IDE extension, web app, GitHub app.
3. **Integration surface:** can it be called via API/MCP/CLI, or is it manual UI only?
4. **Data/privacy:** what code/metrics are sent to Google.
5. **Cost/limits:** free/preview quotas.

## Integration patterns
- **Manual bridge:** use Labs tool for a subtask (design/code suggestion), bring result back into Spyro repo.
- **GitHub bridge:** if tool operates on PRs (Jules-style), connect the same repo Spyro works on.
- **No direct MCP/API:** document as external tool; do not fake integration.

## Spyro-specific notes
- Spyro already has its own agent/build/preview loop; Google Labs tools may complement (UI ideation, PR review) but should not replace core local workflow without a real API.
- For "Stitch-like" UI generation, prefer Spyro's existing build flow unless the user specifically wants the Labs tool.
- When giving instructions, link the official page and state experiment status may change.

## Guardrails
- Do not claim an API/integration exists without verifying current docs.
- Do not send secrets/private code to external experiments without user confirmation.
- Treat experimental outputs as drafts; review before merging.