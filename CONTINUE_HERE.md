# Spyro Studio continuation notes

This folder is the active project checkout. Open this exact folder to continue the latest work:

`/home/zoomkid/Documents/claude freee spyro/claude-spyro-main`

## Recent work already saved here

- Improved local development server port selection in `server/src/ports.ts` and its server startup callers, so occupied ports can be handled instead of assuming a fixed port.
- Reduced agent startup/tool overhead by loading intent-relevant tools on demand in `server/src/tools/toolsearch.ts` and `server/src/agent/loop.ts`.
- Fixed the development service worker behavior around Vite modules and hot reload in `web/index.html` and `web/src/service-worker.ts`.
- Added Radix UI components used by the web interface; dependency manifests and lockfiles are in this folder.

## Run and verify

From this folder, install dependencies if needed with `npm install`, then start the development app with:

```sh
npm run dev
```

Use the UI/API URLs printed by the dev command; do not assume a particular localhost port because port selection may change when a port is already occupied.

The web and server production builds were run successfully during the previous session. To rebuild both from this checkout, run:

```sh
npm run build
```

## Git state

At the time of this note, this checkout has no Git commit history and the project files show as untracked. The files are present in this folder, but Git is not yet preserving them as a commit. To continue with another AI, open this folder directly and ask it to read this note and inspect the current source before changing anything.
