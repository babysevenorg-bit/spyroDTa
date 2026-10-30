# Packaging — Spyro Studio

Build the portable package for the current operating system:

    npm run package

Output lands in `dist-package/`. On Linux this creates the Linux tarball and
Debian package; on Windows and macOS it creates that platform's portable ZIP.
The desktop installers are built separately with `npm run desktop:linux`,
`node desktop/build-desktop.js windows`, or `node desktop/build-desktop.js macos`.

Portable package names:

| Artifact | Target | Notes |
|---|---|---|
| `claude-free-spyro-<v>-linux-x64.tar.gz` | Linux x64 | Portable; `./install.sh`, no root |
| `claude-free_<v>_amd64.deb` | Debian / Ubuntu x64 | Installs the `claude-free` command |
| `claude-free-spyro-<v>-win-x64.zip` | Windows x64 | `install.ps1`, then `Spyro Studio.cmd` |
| `claude-free-spyro-<v>-macos.zip` | macOS | `Spyro Studio.app` bundle |

Tagged GitHub releases currently include the Linux tarball and `.deb` plus the
Linux AppImage, Windows Setup `.exe`, and macOS `.dmg` desktop installers.
The Windows and macOS portable ZIPs can be built locally, but are not attached
by the release workflow.

## Download page

The download page is driven by `deploy-scripts/release-manifest.json`, which
records one already-published release and the checksums for its assets. Do not
derive this page from the current working-tree package version: it can lag the
published release. Update all manifest fields together from the same GitHub
release, then run:

    node deploy-scripts/generate-download-page.js

The generator writes the page and its matching checksums to the repository root
and `deploy/public/`. It validates that every listed asset uses the manifest's
version and that each checksum is a SHA-256 digest. Every URL points to the
same repository and `v<version>` release tag. Confirm the release exists and
all listed assets are attached before publishing the generated page.

## Targets in one sentence each

- **Web** — already covered: it's a web app. `/manifest.webmanifest` + `/sw.js`
  make it installable as a PWA (Chrome/Edge "Install app") and it opens offline
  from the cached shell once the server is running.
- **Linux** — portable tarball works everywhere; the `.deb` adds a
  `/usr/bin/claude-free` symlink and a `.desktop` entry.
- **Windows** — `install.ps1` copies to `%LOCALAPPDATA%\Programs\Spyro Studio`
  and appends it to the user PATH.
- **macOS** — `.app` bundle that launches the same shell launcher.

## Bundling a Node runtime (optional)

The launcher prefers `packaging/runtime/bin/node` (or `node.exe`) over a system
Node, so the app can run on a machine with no Node installed. Drop a Node
build from https://nodejs.org/dist/ into `packaging/runtime/` and rebuild.

## Notes

- The runtime dependency closure is computed from the installed tree, so it
  can't drift out of sync with `package.json`.
- All user data lives in `~/.claude-free` (or `%USERPROFILE%\.claude-free`),
  never inside the installed app, so upgrades never lose history.
