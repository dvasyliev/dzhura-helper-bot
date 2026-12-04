import { Bot } from "grammy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindOwner } from "./bind-owner.ts";
import { createPairing } from "./pairing.ts";

const sent: string[] = [];

function setup() {
  const pairing = createPairing();
  const onBound = vi.fn();
  const onNewCode = vi.fn();
  const bot = new Bot("1:test", {
    botInfo: { id: 1, is_bot: true, first_name: "B", username: "b" } as never,
  });
  bot.api.config.use(async (_prev, method, payload) => {
    if (method === "sendMessage")
      sent.push(String((payload as { text?: string }).text));
    return {
      ok: true,
      result: { message_id: 1, date: 0, chat: { id: 1 } },
    } as never;
  });
  const bind = bindOwner({ pairing, onBound, onNewCode });
  bot.use((ctx) => bind(ctx));
  const say = (from: number, text: string, type = "private") =>
    bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        date: 0,
        chat: { id: from, type },
        from: { id: from, is_bot: false, first_name: "U" },
        text,
      },
    } as never);
  return { pairing, onBound, onNewCode, say };
}

beforeEach(() => {
  sent.length = 0;
});

describe("bindOwner", () => {
  it("does not bind on a wrong code and says nothing", async () => {
    const { say, onBound } = setup();
    await say(1, "/start WRONG");
    await say(1, "hello");
    await say(1, "/start");
    expect(onBound).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it("binds the sender of the right code and confirms", async () => {
    const { say, onBound, pairing } = setup();
    await say(42, `/start ${pairing.code}`);
    expect(onBound).toHaveBeenCalledWith(42);
    expect(sent).toEqual(["Done, I answer only you now."]);
  });

  it("ignores the right code sent in a group", async () => {
    const { say, onBound, pairing } = setup();
    await say(5, `/start ${pairing.code}`, "supergroup");
    expect(onBound).not.toHaveBeenCalled();
  });

  it("reports a new code after five wrong tries", async () => {
    const { say, onNewCode, pairing } = setup();
    const old = pairing.code;
    for (let i = 0; i < 4; i++) await say(1, "/start WRONGONE");
    expect(onNewCode).not.toHaveBeenCalled();
    await say(1, "/start WRONGONE");
    expect(onNewCode).toHaveBeenCalledWith(pairing.code);
    expect(pairing.code).not.toBe(old);
  });
});
