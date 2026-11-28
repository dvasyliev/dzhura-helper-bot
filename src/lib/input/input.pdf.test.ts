import type { Context } from "grammy";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { mockServer } from "../book/msw.testing.ts";
import { readPdf } from "../book/pdf.ts";
import { StoppedError, withJob } from "../jobs/stop.ts";
import { receiveBook } from "./input.ts";

const job = vi.hoisted(() => ({ stop: new AbortController() }));
vi.mock("../jobs/jobs.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../jobs/jobs.ts")>()),
  startJob: (
    _api: unknown,
    _name: string,
    run: () => Promise<void>,
    onError: (error: unknown) => Promise<void>,
  ) =>
    void withJob({ id: 3, signal: job.stop.signal }, run).catch((error) =>
      job.stop.signal.aborted ? undefined : onError(error),
    ),
}));
vi.mock("../book/pdf.ts", () => ({ readPdf: vi.fn(), placeSource: vi.fn() }));

const server = mockServer();

/** A sent «a.pdf» in chat 5; the job runs at once, as `job.stop` lets it. */
function sentPdf() {
  job.stop = new AbortController();
  server.use(
    http.get("https://api.telegram.org/file/botT/a.pdf", () =>
      HttpResponse.arrayBuffer(new ArrayBuffer(4)),
    ),
  );
  const api = {
    token: "T",
    sendMessage: vi.fn(async () => ({ message_id: 9 })),
    deleteMessage: vi.fn(async () => true),
    editMessageReplyMarkup: vi.fn(async () => true),
  };
  const ctx = {
    message: { document: { file_name: "a.pdf", file_size: 4 } },
    chat: { id: 5 },
    getFile: async () => ({ file_path: "a.pdf" }),
    reply: vi.fn(),
    api,
  } as unknown as Context;
  return { ctx, api };
}

describe("receiveBook, a PDF", () => {
  it("shows «Reading PDF» with «⏹ Stop» and deletes it when the job is stopped", async () => {
    const { ctx, api } = sentPdf();
    vi.mocked(readPdf).mockImplementation(async () => {
      job.stop.abort(new StoppedError());
      throw new StoppedError();
    });
    const show = vi.fn(async () => {});
    await receiveBook(ctx, show);
    await vi.waitFor(() =>
      expect(api.deleteMessage).toHaveBeenCalledWith(5, 9),
    );
    expect(api.sendMessage).toHaveBeenCalledWith(
      5,
      expect.stringContaining("Reading PDF"),
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [[{ text: "⏹ Stop", callback_data: "job:stop:3" }]],
        },
      }),
    );
    expect(api.editMessageReplyMarkup).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  it("keeps «Reading PDF» without the button when the PDF is read", async () => {
    const { ctx, api } = sentPdf();
    vi.mocked(readPdf).mockResolvedValue({
      title: "T",
      chapters: [{ title: "One", text: "Text." }],
    });
    const show = vi.fn(async () => {});
    await receiveBook(ctx, show);
    await vi.waitFor(() => expect(show).toHaveBeenCalledOnce());
    expect(api.editMessageReplyMarkup).toHaveBeenCalledWith(5, 9);
    expect(api.deleteMessage).not.toHaveBeenCalled();
  });
});
