import { join } from "node:path";
import { app, BrowserWindow, shell } from "electron";

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(["https:", "mailto:", "tg:"]);

/** Links the window may hand to the system: web pages, mail and Telegram links, nothing that runs or reads files. */
export function isAllowedExternal(url: string): boolean {
  try {
    return ALLOWED_EXTERNAL_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false; // not a URL, so not a link to open
  }
}

export function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    webPreferences: { preload: join(__dirname, "../preload/index.js") },
  });
  const { webContents } = win;

  // The window shows only the app's own UI: no navigation, no new windows.
  webContents.on("will-navigate", (event) => event.preventDefault());
  webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternal(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  // The UI needs no permission (camera, location, notifications...).
  webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  webContents.session.setPermissionCheckHandler(() => false);

  const devUrl = process.env.ELECTRON_RENDERER_URL;
  const loaded =
    !app.isPackaged && devUrl
      ? win.loadURL(devUrl)
      : win.loadFile(join(__dirname, "../renderer/index.html"));
  loaded.catch((error: unknown) =>
    console.error("Window failed to load", error),
  );
  return win;
}
