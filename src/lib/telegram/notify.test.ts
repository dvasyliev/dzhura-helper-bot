import type { Api } from "grammy";
import { afterEach, describe, expect, it, vi } from "vitest";
import { notify } from "./notify.ts";

const apiWith = (sendMessage: unknown) => ({ sendMessage }) as unknown as Api;

describe("notify", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends the text as HTML and returns the sent message", async () => {
    const sent = { message_id: 4 };
    const sendMessage = vi.fn(async () => sent);
    expect(await notify(apiWith(sendMessage), 5, "hi")).toBe(sent);
    expect(sendMessage).toHaveBeenCalledWith(5, "hi", { parse_mode: "HTML" });
  });

  it("returns undefined and logs when sendMessage fails", async () => {
    const error = new Error("boom");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const sendMessage = vi.fn(async () => {
      throw error;
    });
    expect(await notify(apiWith(sendMessage), 5, "x")).toBeUndefined();
    expect(log).toHaveBeenCalledWith("sendMessage to chat 5 failed:", error);
  });
});
