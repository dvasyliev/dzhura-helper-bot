import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileUrl } from "../../shared/file-url";

// The real module is Electron itself, which only runs inside Electron.
const electron = vi.hoisted(() => ({
  protocol: { handle: vi.fn(), registerSchemesAsPrivileged: vi.fn() },
  shell: { openPath: vi.fn(), showItemInFolder: vi.fn() },
}));
vi.mock("electron", () => electron);

const {
  copyToInbox,
  handleFiles,
  openFile,
  registerFileScheme,
  resolveInside,
} = await import("./index");

let root: string;
let dataDir: string;
let outside: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "dzhura-files-")));
  dataDir = join(root, "data");
  outside = join(root, "secret.txt");
  await mkdir(join(dataDir, "a"), { recursive: true });
  await writeFile(join(dataDir, "a", "b.mp3"), "0123456789");
  await writeFile(outside, "secret");
  vi.clearAllMocks();
});

afterEach(() => rm(root, { recursive: true, force: true }));

describe("resolveInside", () => {
  it("returns the real path of data/a/b.mp3", async () => {
    const real = await resolveInside(dataDir, join(dataDir, "a", "b.mp3"));
    expect(real).toBe(join(dataDir, "a", "b.mp3"));
  });

  it("a path with .. out of data/ is refused", async () => {
    const sneaky = join(dataDir, "a", "..", "..", "secret.txt");
    expect(await resolveInside(dataDir, sneaky)).toBeUndefined();
  });

  it("a symlink inside data/ pointing outside is refused", async () => {
    await symlink(outside, join(dataDir, "link.txt"));
    expect(
      await resolveInside(dataDir, join(dataDir, "link.txt")),
    ).toBeUndefined();
  });

  it("a symlink inside data/ pointing inside is followed", async () => {
    await symlink(join(dataDir, "a", "b.mp3"), join(dataDir, "ok.mp3"));
    expect(await resolveInside(dataDir, join(dataDir, "ok.mp3"))).toBe(
      join(dataDir, "a", "b.mp3"),
    );
  });

  it("a missing file is refused", async () => {
    expect(
      await resolveInside(dataDir, join(dataDir, "nope.mp3")),
    ).toBeUndefined();
  });

  it("a missing file is refused without a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await resolveInside(dataDir, join(dataDir, "nope.mp3"));
    await resolveInside(dataDir, join(dataDir, "a", "b.mp3", "below"));
    expect(warn).not.toHaveBeenCalled(); // ENOENT, ENOTDIR
    warn.mockRestore();
  });

  it("a symlink loop is refused and warned with its code and path", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const loop = join(dataDir, "loop");
    await symlink(loop, loop);

    expect(await resolveInside(dataDir, loop)).toBeUndefined();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("ELOOP");
    expect(String(warn.mock.calls[0]?.[0])).toContain(loop);
    warn.mockRestore();
  });

  it("an empty path (a file only the phone has) is refused, not read as data/", async () => {
    expect(await resolveInside(dataDir, "")).toBeUndefined();
  });

  it("data/ itself is refused", async () => {
    expect(await resolveInside(dataDir, dataDir)).toBeUndefined();
  });

  it("a folder next to data/ with the same name prefix is refused", async () => {
    const sibling = join(root, "data-other");
    await mkdir(sibling);
    await writeFile(join(sibling, "x.txt"), "x");
    expect(
      await resolveInside(dataDir, join(sibling, "x.txt")),
    ).toBeUndefined();
  });

  it("a relative path is refused", async () => {
    expect(await resolveInside(dataDir, "a/b.mp3")).toBeUndefined();
  });
});

describe("copyToInbox", () => {
  it("copies with a unique name and keeps the source", async () => {
    const source = join(root, "book.epub");
    await writeFile(source, "epub bytes");

    const { path: first } = await copyToInbox(root, source);
    const { path: second } = await copyToInbox(root, source);

    expect(first).not.toBe(second);
    expect(first.startsWith(join(root, "data", "mirror", "inbox"))).toBe(true);
    expect(first.endsWith("book.epub")).toBe(true);
    expect(await readFile(first, "utf8")).toBe("epub bytes");
    expect(await readFile(source, "utf8")).toBe("epub bytes");
  });

  it("leaves the copy with a fresh mtime, even when the source is old", async () => {
    const source = join(root, "old.epub");
    await writeFile(source, "x");
    const longAgo = new Date(Date.now() - 30 * 86_400_000);
    await utimes(source, longAgo, longAgo);

    const { path: copy, sourceMtimeMs } = await copyToInbox(root, source);

    // The bot deletes inbox files older than a day by mtime.
    expect(Date.now() - (await stat(copy)).mtimeMs).toBeLessThan(60_000);
    // The bot's file id comes from the source's mtime, the same at every drop.
    expect(sourceMtimeMs).toBe(longAgo.getTime());
  });
});

describe("fileUrl", () => {
  it("uses the dzhura-file scheme, never file:", () => {
    expect(fileUrl("/x/y.mp3").startsWith("dzhura-file://")).toBe(true);
  });
});

/** The handler `handleFiles` registered for the scheme. */
function handler(): (request: Request) => Promise<Response> {
  handleFiles(dataDir);
  expect(electron.protocol.handle).toHaveBeenCalledWith(
    "dzhura-file",
    expect.any(Function),
  );
  return electron.protocol.handle.mock.calls[0]![1];
}

describe("registerFileScheme", () => {
  it("makes dzhura-file standard, secure and streamable", () => {
    registerFileScheme();
    expect(electron.protocol.registerSchemesAsPrivileged).toHaveBeenCalledWith([
      {
        scheme: "dzhura-file",
        privileges: {
          standard: true,
          secure: true,
          stream: true,
          supportFetchAPI: true,
        },
      },
    ]);
  });
});

describe("handleFiles", () => {
  it("serves the whole file with its type and range support", async () => {
    const response = await handler()(
      new Request(fileUrl(join(dataDir, "a", "b.mp3"))),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("content-length")).toBe("10");
    expect(await response.text()).toBe("0123456789");
  });

  it.each([
    ["bytes=2-4", "bytes 2-4/10", "234"],
    ["bytes=7-", "bytes 7-9/10", "789"],
    ["bytes=-3", "bytes 7-9/10", "789"],
    ["bytes=5-999", "bytes 5-9/10", "56789"],
  ])("answers Range %s with 206", async (range, contentRange, body) => {
    const response = await handler()(
      new Request(fileUrl(join(dataDir, "a", "b.mp3")), {
        headers: { Range: range },
      }),
    );
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(contentRange);
    expect(response.headers.get("content-length")).toBe(String(body.length));
    expect(await response.text()).toBe(body);
  });

  it.each(["bytes=10-", "bytes=5-2", "bytes=-0"])(
    "answers an unsatisfiable Range %s with 416",
    async (range) => {
      const response = await handler()(
        new Request(fileUrl(join(dataDir, "a", "b.mp3")), {
          headers: { Range: range },
        }),
      );
      expect(response.status).toBe(416);
      expect(response.headers.get("content-range")).toBe("bytes */10");
    },
  );

  it("serves the whole file for a Range it does not understand", async () => {
    const response = await handler()(
      new Request(fileUrl(join(dataDir, "a", "b.mp3")), {
        headers: { Range: "bytes=0-1,3-4" },
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("0123456789");
  });

  it("refuses a file outside data/ with 404", async () => {
    const response = await handler()(new Request(fileUrl(outside)));
    expect(response.status).toBe(404);
  });

  it("refuses a missing file with 404", async () => {
    const response = await handler()(
      new Request(fileUrl(join(dataDir, "nope.mp3"))),
    );
    expect(response.status).toBe(404);
  });

  it("refuses an empty path with 404", async () => {
    const response = await handler()(new Request(fileUrl("")));
    expect(response.status).toBe(404);
  });

  it("refuses a badly encoded URL with 404", async () => {
    const response = await handler()(
      new Request("dzhura-file://file/%E0%A4%A"),
    );
    expect(response.status).toBe(404);
  });

  it.each([
    "my book.mp3",
    "Книга №1 — Розділ.mp3",
    "a#b.mp3",
    "what?.mp3",
    "100%.mp3",
    "50%25 #1 ?x.mp3",
  ])("fileUrl round-trips the name %s", async (name) => {
    const path = join(dataDir, name);
    await writeFile(path, "round trip");

    const response = await handler()(new Request(fileUrl(path)));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("round trip");
  });
});

describe("openFile", () => {
  it("opens a file inside data/ with its default app", async () => {
    const path = join(dataDir, "a", "b.mp3");
    await openFile(dataDir, path, false);
    expect(electron.shell.openPath).toHaveBeenCalledWith(path);
    expect(electron.shell.showItemInFolder).not.toHaveBeenCalled();
  });

  it("reveals a file inside data/ in Finder", async () => {
    const path = join(dataDir, "a", "b.mp3");
    await openFile(dataDir, path, true);
    expect(electron.shell.showItemInFolder).toHaveBeenCalledWith(path);
    expect(electron.shell.openPath).not.toHaveBeenCalled();
  });

  it("does nothing for a file outside data/", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await openFile(dataDir, outside, false);
    await openFile(dataDir, outside, true);
    expect(electron.shell.openPath).not.toHaveBeenCalled();
    expect(electron.shell.showItemInFolder).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
