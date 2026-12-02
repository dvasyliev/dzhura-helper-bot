import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

type CheckHandler = (
  contents: unknown,
  permission: string,
  origin: string,
) => boolean;
type RequestHandler = (
  contents: unknown,
  permission: string,
  done: (allow: boolean) => void,
  details: { requestingUrl?: string },
) => void;

const electron = vi.hoisted(() => {
  const handlers: { check?: CheckHandler; request?: RequestHandler } = {};
  const telegramSession = {
    getUserAgent: () => "Mozilla/5.0 Chrome/140 Electron/39 Джура/1.0",
    setUserAgent: vi.fn(),
    setPermissionCheckHandler: (h: CheckHandler) => (handlers.check = h),
    setPermissionRequestHandler: (h: RequestHandler) => (handlers.request = h),
  };
  return {
    handlers,
    app: { getName: () => "Джура" },
    session: { fromPartition: () => telegramSession },
    shell: { openExternal: vi.fn() },
    WebContentsView: class {},
  };
});
vi.mock("electron", () => electron);

const { createTelegram } = await import("./index");

const GROUP = "-1001_16";

function setup() {
  const webContents = Object.assign(new EventEmitter(), {
    executeJavaScript: vi.fn((_code: string) => Promise.resolve()),
    loadURL: vi.fn(() => Promise.resolve()),
    setWindowOpenHandler: vi.fn(),
  });
  electron.WebContentsView = class {
    webContents = webContents;
  };
  const onOpen = vi.fn();
  const telegram = createTelegram({
    allowed: (hash) => hash === "42" || hash === GROUP,
    onOpen,
    start: "42",
  });
  const navigate = (hash: string, isMainFrame = true) =>
    webContents.emit(
      "did-navigate-in-page",
      {},
      `https://web.telegram.org/a/#${hash}`,
      isMainFrame,
    );
  const scripts = () =>
    webContents.executeJavaScript.mock.calls.map(([code]) => String(code));
  return { telegram, webContents, onOpen, navigate, scripts };
}

beforeEach(() => vi.clearAllMocks());

describe("createTelegram", () => {
  it("marks the page read-only when Web A itself moves into a library topic, and back", () => {
    const { telegram, onOpen, navigate, scripts } = setup();
    navigate(GROUP);
    expect(telegram.current()).toBe(GROUP);
    expect(onOpen).toHaveBeenCalledWith(GROUP);
    expect(scripts().at(-1)).toContain('"data-dz-group", true');
    navigate("42");
    expect(scripts().at(-1)).toContain('"data-dz-group", false');
  });

  it("sends a move to a chat outside the list back to the current one", () => {
    const { telegram, navigate, scripts } = setup();
    navigate("777000");
    expect(telegram.current()).toBe("42");
    expect(scripts().at(-1)).toContain("location.reload()");
    expect(scripts().at(-1)).toContain('"#42"');
  });

  it("ignores in-page moves of a sub-frame", () => {
    const { navigate, scripts } = setup();
    navigate("777000", false);
    expect(scripts()).toEqual([]);
  });

  it("lets only Web A use fullscreen and copying; no notifications", () => {
    const { check, request } = electron.handlers;
    const web = "https://web.telegram.org";
    expect(check!({}, "fullscreen", web)).toBe(true);
    expect(check!({}, "clipboard-sanitized-write", web)).toBe(true);
    expect(check!({}, "notifications", web)).toBe(false);
    expect(check!({}, "fullscreen", "https://evil.example")).toBe(false);
    const done = vi.fn();
    request!({}, "fullscreen", done, { requestingUrl: `${web}/a/#42` });
    request!({}, "notifications", done, { requestingUrl: `${web}/a/#42` });
    request!({}, "fullscreen", done, {
      requestingUrl: "https://evil.example/",
    });
    expect(done.mock.calls).toEqual([[true], [false], [false]]);
  });
});
