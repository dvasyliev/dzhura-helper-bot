import type { Context } from "grammy";
import { describe, expect, it, vi } from "vitest";
import { enableYoutube, upload } from "./upload.ts";

const publish = vi.fn();
vi.mock("./youtube.ts", () => ({ youtube: () => ({ publish }) }));
vi.mock("../../lib/library/karaoke.ts", () => ({ songs: vi.fn() }));

const video = { file: "/k/S.mp4", title: "S", original: "https://y/1" };
const fakeCtx = () => {
  const sendMessage = vi.fn();
  return { ctx: { api: { sendMessage } } as unknown as Context, sendMessage };
};

describe("upload", () => {
  it("stays silent when nothing is set up", async () => {
    const { ctx, sendMessage } = fakeCtx();
    const started = vi.fn();
    expect(await upload(ctx, 7, video, started)).toEqual({
      notInPlaylist: false,
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
  });

  it("still reports a real YouTube failure", async () => {
    enableYoutube({ clientId: "i", clientSecret: "s", playlistId: "p" });
    publish.mockRejectedValueOnce(new Error("boom"));
    const { ctx, sendMessage } = fakeCtx();
    await upload(ctx, 7, video, async () => {});
    expect(sendMessage).toHaveBeenCalledWith(
      7,
      expect.stringContaining("Didn't upload to YouTube"),
      expect.anything(),
    );
  });
});
