---
name: video-to-skill
description: Turn a tutorial video (YouTube link or local file) into a reusable, installable AI agent skill using video-to-skill (v2s). Use when the user wants to capture a workflow shown in a video and convert it into a SKILL.md/procedure an agent can follow.
---

# Video to Skill (v2s)

Convert tutorial videos into verified, installable agent skills. Reads screen + narration, extracts steps, and packages them as a skill.

- Primary project: https://github.com/brenoepics/video-to-skill (MIT, local-first)
- Site: https://v2s.dev
- Related/alternatives: `Paldom/video-to-skill`, `Lum1104/video-to-skill` (different implementations).

## When to use
- User has a tutorial/demo video and wants an agent to learn the workflow.
- Convert "how to do X" video into a repeatable SKILL.md.
- Build internal skills from screen recordings.

## How it works (brenoepics/video-to-skill)
- Takes a YouTube URL or local video file.
- Extracts narration/audio and reads on-screen content.
- Produces structured steps/instructions.
- Verifies steps where possible and outputs an installable skill.

## Install
Follow the project's README for the current method. Common pattern:
```bash
# see https://github.com/brenoepics/video-to-skill for latest install
# example (check README):
pip install video-to-skill
# or clone + run per docs
```
Requires Python (and any dependencies listed by the project, e.g., ffmpeg/whisper tooling as applicable). Confirm actual requirements in README before running.

## Basic usage
```bash
# From a YouTube link
v2s "https://www.youtube.com/watch?v=..."

# From a local file
v2s ./tutorial.mp4
```
(Confirm the exact CLI name/flags with `v2s --help` or the repo README.)

## Output -> Spyro skill
The generated skill should be placed where Spyro loads skills:
- Project/user skill: `.claude/skills/<skill-name>/SKILL.md`
- Spyro built-in (this repo): `server/skills/<skill-name>/SKILL.md`

After placing it, reload/restart so the SkillLoader picks it up. Validate frontmatter:
```md
---
name: my-skill
description: What it does and when to use it.
---
```

## Quality checklist
- Watch for hallucinated steps: verify against the video.
- Ensure commands/paths are real and safe.
- Remove secrets, personal data, or copyrighted transcript dumps not needed for the procedure.
- Keep the skill procedural: prerequisites, steps, verification, rollback.

## Spyro integration notes
- Good for turning internal demo recordings into Spyro/agent skills.
- Pair with `codebase-memory-mcp` when the video teaches a codebase workflow: skill gives procedure, graph gives code navigation.
- If the video contains UI clicks, include selectors/text cues and a manual verification step.