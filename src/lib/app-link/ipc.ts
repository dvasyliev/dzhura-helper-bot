import type { ToApp } from "./protocol.ts";

/** The IPC channel to the Mac app that started this process; undefined when no parent process opened one. */
export function parentLink():
  | {
      send(m: ToApp): void;
      onMessage(fn: (m: unknown) => void): void;
      onDisconnect(fn: () => void): void;
    }
  | undefined {
  if (!process.send) return undefined;
  return {
    send(m) {
      // The app can quit while the bot still finishes a reply: a send then would throw, so it is logged and dropped.
      if (!process.connected) {
        console.error(`app link: the app is gone, ${m.type} not sent`);
        return;
      }
      process.send?.(m, (error: Error | null) => {
        if (error) console.error(`app link: sending ${m.type} failed:`, error);
      });
    },
    onMessage(fn) {
      process.on("message", fn);
    },
    onDisconnect(fn) {
      process.on("disconnect", fn);
    },
  };
}
