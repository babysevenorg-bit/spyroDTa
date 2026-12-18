# Spyro Box (Mobile)

React Native (Expo) companion app for Spyro developers.

## What it does (MVP)
- Scan a Spyro Box QR code or paste a preview URL
- Open the preview inside the app (WebView)
- Quick actions: reload, share, copy URL
- Recent previews list

UI matches Spyro Main (dark warm palette, orange accent).

## Run
```bash
cd spyro-box
npm install
npm run start
```

Then open with Expo Go (Android/iOS) or run an emulator.

## Notes
- Phone must be on the same Wi‑Fi as your computer for LAN preview URLs.
- Tunnel/public links work from anywhere (when started from Spyro Box).
- Next: pairing token, live status/logs, tunnel controls, push notifications.
