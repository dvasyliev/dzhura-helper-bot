import type { Context } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const publish = vi.fn();
vi.mock("./youtube.ts", () => ({ youtube: () => ({ publish }) }));
const bunnyPublish = vi.fn();
vi.mock("../../lib/bunny/stream.ts", () => ({
  bunnyStream: () => ({ publish: bunnyPublish }),
  bunnyLinks: () => ({}),
}));
vi.mock("../../lib/library/karaoke.ts", () => ({ songs: vi.fn() }));

const video = { file: "/k/S.mp4", title: "S", original: "https://y/1" };
const fakeCtx = () => {
  const sendMessage = vi.fn();
  return { ctx: { api: { sendMessage } } as unknown as Context, sendMessage };
};

// upload.ts keeps the enabled channel in module state: each test starts from a fresh module.
beforeEach(() => vi.resetModules());

describe("upload", () => {
  it("stays silent when nothing is set up", async () => {
    const { upload } = await import("./upload.ts");
    const { ctx, sendMessage } = fakeCtx();
    const started = vi.fn();
    expect(await upload(ctx, 7, video, started)).toEqual({
      notInPlaylist: false,
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
  });

  it("still reports a real YouTube failure", async () => {
    const { enableYoutube, upload } = await import("./upload.ts");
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

describe("uploadToBunny", () => {
  it("does nothing when Bunny is off", async () => {
    const { uploadToBunny } = await import("./upload.ts");
    expect(await uploadToBunny(video)).toBeUndefined();
    expect(bunnyPublish).not.toHaveBeenCalled();
  });

  it("uploads the video when Bunny is on", async () => {
    const { enableBunny, uploadToBunny } = await import("./upload.ts");
    enableBunny({ libraryId: "l", apiKey: "k" });
    bunnyPublish.mockResolvedValueOnce("https://play/1");
    expect(await uploadToBunny(video)).toBe("https://play/1");
    expect(bunnyPublish).toHaveBeenCalledWith({ file: "/k/S.mp4", title: "S" });
  });
});
