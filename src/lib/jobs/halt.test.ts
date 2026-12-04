import type { Api } from "grammy";
import { expect, it, vi } from "vitest";
import { haltQueue, startJob } from "./jobs.ts";

vi.mock("../telegram/owner.ts", () => ({ ownerId: () => 7 }));

it("after the queue is halted, the jobs waiting behind the running one never start, and none starts later", async () => {
  const api = {
    sendMessage: vi.fn(async () => ({ message_id: 1 })),
    editMessageText: vi.fn(async () => true),
    deleteMessage: vi.fn(async () => true),
  };
  const bot = api as unknown as Api;
  let finish!: () => void;
  const first = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const second = vi.fn(async () => {});
  const third = vi.fn(async () => {});
  startJob(bot, "first", first, vi.fn());
  startJob(bot, "second", second, vi.fn());
  startJob(bot, "third", third, vi.fn());

  haltQueue();
  finish(); // the running job ends, as when its script is killed
  await vi.waitFor(() => expect(first).toHaveBeenCalledOnce());
  await new Promise((resolve) => setTimeout(resolve, 20));
  startJob(bot, "late", third, vi.fn());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(second).not.toHaveBeenCalled();
  expect(third).not.toHaveBeenCalled();
});
