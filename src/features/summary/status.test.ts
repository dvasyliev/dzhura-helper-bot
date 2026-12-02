import type { Api } from "grammy";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setShowFiles } from "../../lib/mirror/show.ts";
import { setOwnerId } from "../../lib/telegram/owner.ts";
import { status } from "./status.ts";

afterEach(() => setShowFiles(undefined));

describe("status", () => {
  it("finish shows the result files under the «✅ Done» line", async () => {
    setOwnerId(5);
    const show = vi.fn();
    setShowFiles(show);
    const api = {
      sendMessage: vi.fn(async () => ({ message_id: 12 })),
      editMessageText: vi.fn(async () => true),
    };
    const line = await status(api as unknown as Api, "Lecture");
    await line.step("Brief Audio (UA)");
    await line.finish("Brief Audio (UA)", "https://t.me/c/1/2/4", "1 min", [
      "/data/summary/Lecture/brief - Oksana.mp3",
    ]);
    expect(api.editMessageText).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledWith(12, [
      "/data/summary/Lecture/brief - Oksana.mp3",
    ]);
  });
});
