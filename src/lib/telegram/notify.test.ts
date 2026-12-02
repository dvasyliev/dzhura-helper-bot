import type { Api } from "grammy";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setShowFiles } from "../mirror/show.ts";
import { notify } from "./notify.ts";

const apiWith = (sendMessage: unknown) => ({ sendMessage }) as unknown as Api;

describe("notify", () => {
  afterEach(() => {
    setShowFiles(undefined);
    vi.restoreAllMocks();
  });

  it("sends the text as HTML and returns the sent message", async () => {
    const sent = { message_id: 4 };
    const sendMessage = vi.fn(async () => sent);
    expect(await notify(apiWith(sendMessage), 5, "hi")).toBe(sent);
    expect(sendMessage).toHaveBeenCalledWith(5, "hi", { parse_mode: "HTML" });
  });

  it("with files calls showFiles with the sent message id", async () => {
    const show = vi.fn();
    setShowFiles(show);
    const sendMessage = vi.fn(async () => ({ message_id: 4 }));
    await notify(apiWith(sendMessage), 5, "done", {}, ["data/a.mp3"]);
    expect(show).toHaveBeenCalledWith(4, ["data/a.mp3"]);
  });

  it("without files does not call showFiles", async () => {
    const show = vi.fn();
    setShowFiles(show);
    await notify(apiWith(vi.fn(async () => ({ message_id: 4 }))), 5, "done");
    expect(show).not.toHaveBeenCalled();
  });

  it("returns undefined and logs when sendMessage fails", async () => {
    const error = new Error("boom");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const show = vi.fn();
    setShowFiles(show);
    const sendMessage = vi.fn(async () => {
      throw error;
    });
    expect(
      await notify(apiWith(sendMessage), 5, "x", {}, ["data/a.mp3"]),
    ).toBeUndefined();
    expect(log).toHaveBeenCalledWith("sendMessage to chat 5 failed:", error);
    expect(show).not.toHaveBeenCalled();
  });
});
