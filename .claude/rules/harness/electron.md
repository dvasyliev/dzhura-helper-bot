---
paths:
  - "desktop/**"
---

<!-- Written by the codebase-harness plugin. Change it with /codebase-harness:setup; edits here are merged on update. -->

# Electron

What the desktop app's configs cannot hold. Where code goes is in `structure-electron.md`.

## Windows

- `BrowserWindow`: leave `contextIsolation`, `sandbox` and `nodeIntegration: false` at their defaults. Never set `webSecurity: false`, `allowRunningInsecureContent`, `experimentalFeatures` or `enableBlinkFeatures`.
- A window loads only the app's own UI: the dev server URL in dev, the built files otherwise. Cancel `will-navigate` and deny in `setWindowOpenHandler`; open links with `shell.openExternal`, only after checking the scheme against an allow-list (`https:`, `mailto:`).
- `session.setPermissionRequestHandler` denies by default; allow a permission only where a feature needs it.
- The renderer's `index.html` sets a Content-Security-Policy with `script-src 'self'`.

## IPC

- A fixed list of channels, named in shared code. Every handler checks that `event.senderFrame` belongs to the app's window, and validates its payload with the project's validation library before using it.

## Files and processes

- Files shown in the window go through a custom protocol (`protocol.handle`) limited to one folder: resolve the requested path with `realpath` and refuse it outside the folder. Register the scheme as privileged with `stream: true`, so audio and video can seek. Never `file://`.
- A child process main starts runs in its own process group (`detached: true`). Stop it by signalling the group, then kill the group after a time limit. A child that talks over the IPC channel exits on `disconnect`, so it never outlives a crashed app.

## Builds

- Set `appId` once, in `desktop/electron-builder.yml`, before the first build people keep: changing it later moves the app's user data folder.
- Never add a `build` key to `desktop/package.json`: electron-builder then ignores `electron-builder.yml`.
- Dependabot or the author bumps `electron`; nothing else changes its version.
- Anything that starts Electron removes `ELECTRON_RUN_AS_NODE` from its environment (`env -u ELECTRON_RUN_AS_NODE`); with it set, Electron runs as plain Node and opens no window.
- To distribute the app, replace the ad-hoc signing identity (`identity: "-"`) with a Developer ID and add notarization. Never ship `identity: null` on macOS: the app does not start.
