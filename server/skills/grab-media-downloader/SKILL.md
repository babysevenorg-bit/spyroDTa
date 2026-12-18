---
name: grab-media-downloader
description: Use a "Grab" media-downloader tool to save video/audio/subtitles from supported sites for authorized/offline use. Use when the user asks about Grab (Asta39/grab or similar yt-dlp-based downloaders), downloading media, or integrating a downloader into a workflow.
---

# Grab (Media Downloader)

"Grab" can refer to multiple projects; pick the one that matches the user's platform/need. The most relevant open-source "Grab" for media downloading is **Asta39/grab** (Flutter app, `yt-dlp` powered).

- Asta39/grab: https://github.com/Asta39/grab (GPL-3.0) — Android/macOS/Windows, paste link -> get file.
- Alternatives: `jely2002/youtube-dl-gui` (Open Video Downloader), `yt-dlp` CLI.

## When to use
- User wants to download video/audio/subtitles from a supported URL for personal/offline/authorized use.
- User mentions "Grab" downloader specifically.
- Need a simple GUI or CLI workflow around `yt-dlp`.

## Asta39/grab (app)
- Supports many sites via `yt-dlp` engine (YouTube, TikTok, Instagram, etc., per project claims).
- Download video/audio/subtitles.

### Setup
Use releases from the repo/homepage, or build from source:
```bash
git clone https://github.com/Asta39/grab.git
cd grab
# Flutter build per repo README (flutter pub get / flutter build <platform>)
```

## CLI fallback (yt-dlp) — most scriptable
```bash
# Install yt-dlp (pick one)
python3 -m pip install -U yt-dlp
# or use system package / release binary

# Download best video+audio
yt-dlp "<url>"

# Audio only
yt-dlp -x --audio-format mp3 "<url>"

# Subtitles
yt-dlp --write-subs --sub-langs en --skip-download "<url>"
```

## Spyro integration notes
- For automation, prefer `yt-dlp` CLI with explicit output paths.
- Save downloads into the user's chosen folder; show the final path.
- Check `yt-dlp --version` and update when extractors break.

## Guardrails
- **Only download content the user owns or is authorized to download.** Respect copyright, platform Terms of Service, and local law.
- Do not bypass DRM or access controls.
- Do not use for piracy or unauthorized redistribution.
- Be transparent about limitations; some sites require login/cookies and may be disallowed.