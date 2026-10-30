---
name: troubleshooting
description: Diagnose failures from actual logs and state, distinguish root causes from symptoms, and confirm a repair
---

# Troubleshooting

Use this when the user reports a broken feature, failed command, startup issue, or confusing behavior.

- Reproduce the problem from available evidence: logs, error text, configuration, process state, and relevant source. Do not guess from a symptom alone.
- Find the earliest meaningful failure and trace its cause. Separate environment limitations from code defects and configuration issues.
- Prefer a small repair that addresses the cause. Preserve user files and settings.
- Re-run the relevant operation or build when appropriate and verify the original failure is resolved. Report what evidence confirms the result.
- If a fix depends on a condition unavailable in this environment, state that condition plainly and give the user the next concrete step.
