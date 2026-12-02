import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fromAppSchema, type MirrorMessage, type ToApp } from "./protocol.ts";
import { ChatRecord } from "./record.ts";

const message = (
  id: number,
  extra: Partial<MirrorMessage> = {},
): MirrorMessage => ({
  id,
  date: 1000 + id,
  from: "bot",
  html: `<b>${id}</b>`,
  ...extra,
});

let dir: string;
let file: string;
let log: ReturnType<typeof vi.spyOn>;
let opened: ChatRecord[];
beforeEach(async () => {
  opened = [];
  dir = await mkdtemp(path.join(tmpdir(), "mirror-"));
  file = path.join(dir, "mirror", "history.json");
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  await Promise.all(opened.map((record) => record.flush()));
  log.mockRestore();
  await rm(dir, { recursive: true, force: true });
});

function open(): ChatRecord {
  const record = new ChatRecord(file);
  opened.push(record);
  return record;
}

function recorded(record: ChatRecord): ToApp[] {
  const changes: ToApp[] = [];
  record.onChange((change) => changes.push(change));
  return changes;
}

describe("ChatRecord", () => {
  it("upsert then get returns the message; the same id replaces it and emits upsert", () => {
    const record = open();
    const changes = recorded(record);
    record.upsert(message(1));
    expect(record.get(1)).toEqual(message(1));
    record.upsert(message(1, { html: "new" }));
    expect(record.all()).toEqual([message(1, { html: "new" })]);
    expect(changes).toEqual([
      { type: "upsert", message: message(1) },
      { type: "upsert", message: message(1, { html: "new" }) },
    ]);
  });

  it("patch merges and sets edited only when html or text changed", () => {
    const record = open();
    record.upsert(message(1));
    record.patch(1, { buttons: [[{ text: "Ok", data: "ok" }]] });
    expect(record.get(1)?.edited).toBeUndefined();
    expect(record.get(1)?.buttons).toEqual([[{ text: "Ok", data: "ok" }]]);
    record.patch(1, { html: "<b>1</b>" });
    expect(record.get(1)?.edited).toBeUndefined();
    record.patch(1, { html: "changed" });
    expect(record.get(1)).toMatchObject({ html: "changed", edited: true });
  });

  it("patch of an unknown id does nothing", () => {
    const record = open();
    const changes = recorded(record);
    record.patch(5, { html: "x" });
    expect(record.all()).toEqual([]);
    expect(changes).toEqual([]);
  });

  it("delete removes and emits delete", () => {
    const record = open();
    record.upsert(message(1));
    const changes = recorded(record);
    record.delete(1);
    expect(record.get(1)).toBeUndefined();
    expect(changes).toEqual([{ type: "delete", id: 1 }]);
  });

  it("attach appends files to an existing message; an unknown id does nothing", () => {
    const record = open();
    const first = { path: "/a.mp3", name: "a.mp3", kind: "audio" as const };
    const second = { path: "/b.mp3", name: "b.mp3", kind: "audio" as const };
    record.upsert(message(1, { files: [first] }));
    const changes = recorded(record);
    record.attach(1, [second]);
    expect(record.get(1)?.files).toEqual([first, second]);
    record.attach(9, [first]);
    expect(record.get(9)).toBeUndefined();
    expect(changes).toHaveLength(1);
  });

  it("a listener that throws is logged and does not stop the change or the other listeners", async () => {
    const record = open();
    const failure = new Error("window destroyed");
    record.onChange(() => {
      throw failure;
    });
    const changes = recorded(record);
    expect(() => record.upsert(message(1))).not.toThrow();
    expect(record.get(1)).toEqual(message(1));
    expect(changes).toEqual([{ type: "upsert", message: message(1) }]);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("upsert"),
      failure,
    );
    await record.flush();
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual([message(1)]);
  });

  it("a new ChatRecord on the same file has the same messages after load", async () => {
    const record = open();
    record.upsert(message(1));
    record.upsert(message(2, { from: "owner", text: "hi", via: "mac" }));
    record.upsert(message(3));
    record.delete(1);
    await record.flush();
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(record.all());
    const again = open();
    await again.load();
    expect(again.all()).toEqual(record.all());
    expect(again.all()).toHaveLength(2);
  });

  it("load starts empty from a missing, empty or invalid file and does not throw", async () => {
    const missing = open();
    await missing.load();
    expect(missing.all()).toEqual([]);
    await mkdir(path.dirname(file), { recursive: true });
    for (const content of ["", "{oops", '[{"id":"x"}]']) {
      await writeFile(file, content);
      const record = open();
      await record.load();
      expect(record.all()).toEqual([]);
    }
  });
});

describe("fromAppSchema", () => {
  it("rejects a press with a string messageId and accepts a valid one", () => {
    expect(
      fromAppSchema.safeParse({ type: "press", messageId: "1", data: "x" })
        .success,
    ).toBe(false);
    expect(
      fromAppSchema.safeParse({ type: "press", messageId: 1, data: "x" })
        .success,
    ).toBe(true);
  });
});
