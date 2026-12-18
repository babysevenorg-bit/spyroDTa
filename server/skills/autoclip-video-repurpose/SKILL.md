---
name: autoclip-video-repurpose
description: Use AutoClip (zhouxiaoka/autoclip), an open-source AI video clipping/repurposing tool, to turn long videos into shorts with subtitles/covers/copy. Use when the user wants to auto-clip podcasts/interviews/courses into TikTok/Reels/Shorts/YouTube Shorts, or to set up AutoClip.
---

# AutoClip (AI Video Clipping / Repurposing)

Open-source desktop app that turns long-form video into short clips with subtitles, covers, and publish copy.

- Repo: https://github.com/zhouxiaoka/autoclip
- License: MIT
- Platforms: desktop (local-first workflow)

## When to use
- User wants to repurpose a long video/podcast/interview into short clips.
- Generate subtitles/captions, covers, and platform-ready copy.
- Build an automated clipping pipeline (local/desktop) for TikTok, Reels, YouTube Shorts, Douyin, Xiaohongshu etc.

## What it does (per project)
- Input a video/link and analyze content.
- Auto-select highlight segments.
- Produce clipped shorts with subtitles/captions.
- Generate cover/title/copy suggestions for publishing.
- Desktop UI; project also exposes agent/MCP-oriented workflows (confirm current version in README).

## Setup
Follow the repo README for the latest install (dependencies change across versions):
```bash
git clone https://github.com/zhouxiaoka/autoclip.git
cd autoclip
# follow README: install Python/Node deps, ffmpeg, model/API config
```
Common prerequisites to check:
- `ffmpeg` installed and on PATH.
- Python/Node versions required by the repo.
- Any LLM/ASR provider keys configured via env/config (never commit keys).

## Typical workflow
1. Provide source video (local file or supported link).
2. Choose target platform/duration/style.
3. Let AutoClip detect highlights and generate clips.
4. Review clips/subtitles/cover/copy; edit as needed.
5. Export/publish.

## Spyro integration notes
- Use Spyro to automate setup, run scripts, or troubleshoot local deps (ffmpeg, Python env, ports).
- Keep media files in a workspace folder; do not commit large video outputs.
- If integrating with agents, check whether the installed version exposes MCP/tools and configure via Spyro MCP manager.

## Guardrails
- Only process videos the user owns or has rights to repurpose.
- Verify ASR/subtitle accuracy before publishing.
- Keep API keys in env/config outside git.
- For copyrighted/music content, flag publishing/licensing risk to the user.