import { join } from "node:path";
import { app, session, shell, WebContentsView } from "electron";
import { hashFromLink, hashOf, TELEGRAM_URL } from "../chats";
import { isAllowedExternal } from "../shared/external";

/** Telegram's login stays in this partition between launches. */
const PARTITION = "persist:telegram";

type Options = {
  /** Whether chat `hash` is one of Джура's. */
  allowed(hash: string): boolean;
  /** Told each chat Telegram opens, by the app or by a link. */
  onOpen(hash: string): void;
  /** The chat to show first, when known. */
  start?: string;
};

/** The user agent of a plain Chrome: Web A must not see Electron or the app. */
function chromeUserAgent(agent: string): string {
  return agent
    .split(" ")
    .filter(
      (part) =>
        !part.startsWith("Electron/") && !part.startsWith(`${app.getName()}/`),
    )
    .join(" ");
}

const PERMISSIONS = new Set(["fullscreen", "clipboard-sanitized-write"]);

/** Whether `permission` is one Web A gets, asked by a page at `url` (an origin or a full address). */
function allowedPermission(permission: string, url = ""): boolean {
  return (
    PERMISSIONS.has(permission) &&
    URL.parse(url)?.origin === new URL(TELEGRAM_URL).origin
  );
}

/**
 * Telegram Web A limited to Джура's chats: a move to another chat goes back to the last allowed one, a page outside
 * Web A is stopped, a link to one of the chats opens it here and other links open in the browser.
 */
export function createTelegram({ allowed, onOpen, start }: Options) {
  const telegramSession = session.fromPartition(PARTITION);
  telegramSession.setUserAgent(chromeUserAgent(telegramSession.getUserAgent()));
  // Web A's own page may go fullscreen (videos) and copy; no notifications: Web A would show every chat of the account.
  telegramSession.setPermissionRequestHandler(
    (_contents, permission, done, details) =>
      done(allowedPermission(permission, details.requestingUrl)),
  );
  telegramSession.setPermissionCheckHandler((_contents, permission, origin) =>
    allowedPermission(permission, origin),
  );

  const view = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      preload: join(__dirname, "../preload/telegram.js"),
    },
  });
  const { webContents } = view;
  let current = start;

  /** Shows chat `hash`. Web A reads the hash only as it starts, so the page reloads with it. */
  function open(hash: string): void {
    current = hash;
    onOpen(hash);
    webContents
      .executeJavaScript(
        `history.replaceState(null, "", ${JSON.stringify(`#${hash}`)}); location.reload()`,
      )
      .catch((error: unknown) => {
        // No page to script yet (still loading, or it failed): load the chat instead.
        console.warn("telegram: switching by reload failed, loading:", error);
        void webContents.loadURL(`${TELEGRAM_URL}#${hash}`);
      });
  }

  /** Opens `url` when it is a link to one of the chats; true when it did. */
  function openLink(url: string): boolean {
    const hash = hashFromLink(url);
    if (hash === undefined || !allowed(hash)) return false;
    open(hash);
    return true;
  }

  /** Tells the preload's CSS whether a library topic is open: Web A moves between chats without a reload. */
  function markGroup(hash: string): void {
    const inGroup = JSON.stringify(hash.startsWith("-100"));
    webContents
      .executeJavaScript(
        `document.documentElement.toggleAttribute("data-dz-group", ${inGroup})`,
      )
      .catch((error: unknown) =>
        console.error("telegram: marking the chat failed:", error),
      );
  }

  webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (!isMainFrame) return; // a Mini App or a player inside the page
    const hash = hashOf(url);
    if (hash === "") return; // no chat open (starting, or the login page): nothing to guard
    if (allowed(hash)) {
      markGroup(hash);
      if (hash !== current) {
        current = hash;
        onOpen(hash);
      }
    } else if (current !== undefined) {
      open(current);
    }
  });
  webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(TELEGRAM_URL)) return;
    event.preventDefault();
    if (!openLink(url) && isAllowedExternal(url)) void shell.openExternal(url);
  });
  webContents.setWindowOpenHandler(({ url }) => {
    if (!openLink(url) && isAllowedExternal(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  webContents
    .loadURL(start === undefined ? TELEGRAM_URL : `${TELEGRAM_URL}#${start}`)
    .catch((error: unknown) => console.error("Telegram failed to load", error));

  return {
    view,
    open,
    /** The chat shown now; undefined before any. */
    current: () => current,
  };
}
