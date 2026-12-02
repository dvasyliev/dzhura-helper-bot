import { vi } from "vitest";

/** What the karaoke feature's tests replace with fakes; each test file passes these to `vi.mock`. */
export const ownerMock = { ownerId: () => 7 };

export const youtubeMock = {
  youtube: () => ({
    publish: vi.fn(async () => ({
      url: "https://youtu.be/x",
      inPlaylist: false,
    })),
  }),
};

/** The library module with no group: nothing syncs until a test says so. */
export const libraryMock = <T extends object>(original: T) => ({
  ...original,
  syncKaraoke: vi.fn(async () => undefined),
  setMaking: vi.fn(),
  isMaking: vi.fn(() => false),
});

/** A job runs at once, in the test's own flow. */
export const jobsMock = {
  startJob: vi.fn((_api: unknown, _name: string, job: () => Promise<void>) => {
    void job();
  }),
  stopKeyboard: () => undefined,
};

export const pipelineMock = {
  isSeparated: vi.fn(() => false),
  runKaraoke: vi.fn(async function* () {}),
};

/** `lecture0000` is not music, `unknown0000` has no info, any other video is a song. */
export const videoInfoMock = <T extends object>(original: T) => ({
  ...original,
  videoInfo: vi.fn(async (id: string) =>
    id === "lecture0000"
      ? { title: "L", categories: ["Education"], chapters: [] }
      : id === "unknown0000"
        ? undefined
        : { title: "S", categories: ["Music"], chapters: [] },
  ),
});
