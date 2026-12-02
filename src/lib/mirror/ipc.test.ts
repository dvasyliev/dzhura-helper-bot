import { afterEach, describe, expect, it, vi } from "vitest";
import { parentLink } from "./ipc.ts";

const realSend = process.send;
const connected = Object.getOwnPropertyDescriptor(process, "connected");
afterEach(() => {
  process.send = realSend;
  if (connected) Object.defineProperty(process, "connected", connected);
  else delete (process as { connected?: boolean }).connected;
});

describe("parentLink", () => {
  it("is undefined without process.send", () => {
    process.send = undefined;
    expect(parentLink()).toBeUndefined();
  });

  it("logs and drops a message once the channel is closed", () => {
    const send = vi.fn();
    process.send = send;
    Object.defineProperty(process, "connected", {
      value: false,
      configurable: true,
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      parentLink()?.send({ type: "status", status: "running" }),
    ).not.toThrow();
    expect(send).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      "mirror: the app is gone, status not sent",
    );
    log.mockRestore();
  });
});
