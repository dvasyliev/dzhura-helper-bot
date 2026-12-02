import { join } from "node:path";
import { app, BaseWindow, shell, WebContentsView } from "electron";
import { isAllowedExternal } from "../shared/external";

/** The sidebar's width; Telegram takes the rest. */
const SIDEBAR_WIDTH = 260;

/** The sidebar: the app's own UI, with no navigation, no new windows and no permissions. */
function createSidebar(): WebContentsView {
  const view = new WebContentsView({
    webPreferences: { preload: join(__dirname, "../preload/index.js") },
  });
  const { webContents } = view;
  webContents.on("will-navigate", (event) => event.preventDefault());
  webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternal(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  webContents.session.setPermissionCheckHandler(() => false);

  const devUrl = process.env.ELECTRON_RENDERER_URL;
  const loaded =
    !app.isPackaged && devUrl
      ? webContents.loadURL(devUrl)
      : webContents.loadFile(join(__dirname, "../renderer/index.html"));
  loaded.catch((error: unknown) =>
    console.error("The sidebar failed to load", error),
  );
  return view;
}

/** The window: the sidebar on the left, `content` (Telegram) filling the rest. */
export function createWindow(content: WebContentsView): {
  window: BaseWindow;
  sidebar: WebContentsView;
} {
  const window = new BaseWindow({
    width: 1280,
    height: 860,
    minWidth: 720,
    minHeight: 480,
    titleBarStyle: "hiddenInset",
  });
  const sidebar = createSidebar();
  window.contentView.addChildView(sidebar);
  window.contentView.addChildView(content);
  const layout = () => {
    const { width, height } = window.getContentBounds();
    sidebar.setBounds({ x: 0, y: 0, width: SIDEBAR_WIDTH, height });
    content.setBounds({
      x: SIDEBAR_WIDTH,
      y: 0,
      width: width - SIDEBAR_WIDTH,
      height,
    });
  };
  window.on("resize", layout);
  layout();
  return { window, sidebar };
}
