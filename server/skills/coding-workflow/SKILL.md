---
name: coding-workflow
description: Make focused code changes by understanding the project, matching its patterns, and checking the resulting build
---

# Coding Workflow

Use this for programming tasks in a repository.

## Understand before editing
- Read project instructions and inspect the relevant files, call sites, and existing patterns. Identify the smallest change that satisfies the request.
- Check the working tree and preserve unrelated user changes. Do not overwrite user work or secrets.
- Confirm which package or app owns the behavior before editing; update related types, registration, UI, and packaging paths when needed.

## Implement
- Make a focused change with clear names and useful errors. Follow existing conventions and avoid unrelated refactors.
- Keep user-visible behavior and failure states explicit. Ensure packaged/runtime paths work, not just development paths.
- Do not claim a feature is implemented when only a plan or stub exists.

## Check and explain
- Run the relevant build or checks when the user requests verification or when they are necessary to validate the change. Do not state that checks passed if they were not run.
- Summarize files changed, behavior added, checks performed, and any important limitation.
