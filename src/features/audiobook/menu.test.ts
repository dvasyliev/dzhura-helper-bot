import type { Context } from "grammy";
import { describe, expect, it, vi } from "vitest";
import { folderKey } from "../../lib/book/folder-key.ts";
import { setPending } from "../../lib/state/pending.ts";
import { pressButton } from "../../lib/telegram/press.testing.ts";
import { api } from "./api.testing.ts";
import { audiobook } from "./index.ts";
import { offer } from "./offer.ts";

const [A, B, C, D] = ["A - one", "B - two", "C - three", "D - four"];

vi.mock("../../lib/shelf/shelf.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/shelf/shelf.ts")>()),
  shelf: vi.fn(async () => [A, B, C, D]),
  loadBook: vi.fn(async (folder: string) => ({
    folder,
    title: folder,
    author: "x",
    chapters: [
      { title: "1", text: "Це текст книги українською мовою. ".repeat(230) },
    ],
  })),
}));
vi.mock("./library.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./library.ts")>()),
  unfinished: vi.fn(async () => [
    { folder: A, done: 1, total: 3 },
    { folder: B, done: 2, total: 3 },
  ]),
}));
vi.mock("./offer.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./offer.ts")>()),
  offer: vi.fn(async () => {}),
}));

/** Opens the Books menu; returns the callback data of its buttons. */
async function openMenu(): Promise<string[]> {
  const reply = vi.fn(async () => ({}));
  await audiobook.open!({ reply } as unknown as Context);
  const markup = (
    reply.mock.calls[0] as unknown as [
      string,
      { reply_markup: { inline_keyboard: { callback_data: string }[][] } },
    ]
  )[1].reply_markup;
  return markup.inline_keyboard.flat().map((b) => b.callback_data);
}

describe("Books menu list", () => {
  it("opens the pressed book even after a title search replaced the found list", async () => {
    const buttons = await openMenu();
    setPending("found", [C, D]);
    expect(buttons[1]).toBe(`book:${folderKey(B)}`);
    await pressButton(audiobook.composer!, api(), buttons[1]!);
    expect(vi.mocked(offer).mock.calls[0]![1]).toMatchObject({ folder: B });
  });

  it("leaves the search list alone when opened", async () => {
    setPending("found", [C, D]);
    await openMenu();
    const { getPending } = await import("../../lib/state/pending.ts");
    expect(getPending("found")).toEqual([C, D]);
  });
});
