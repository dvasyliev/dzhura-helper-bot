import { useLayoutEffect, useMemo, useRef } from "react";
import type { MirrorMessage } from "../../../../src/lib/mirror/protocol";
import { Message } from "./message";

/** How close to the bottom (in px) the list counts as "at the bottom", where new messages keep it scrolled down. */
const STICK_DISTANCE = 80;

/** The messages of the chat or of one topic, oldest first, scrolled to the newest. */
export function MessageList({
  messages,
  topic,
}: {
  messages: MirrorMessage[];
  /** The topic key; none in the chat. */
  topic?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const byId = useMemo(
    () => new Map(messages.map((m) => [m.id, m])),
    [messages],
  );

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  return (
    <div
      ref={ref}
      role="log"
      aria-label="Messages"
      onScroll={(event) => {
        const el = event.currentTarget;
        atBottom.current =
          el.scrollHeight - el.scrollTop - el.clientHeight < STICK_DISTANCE;
      }}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
    >
      {messages.length === 0 ? (
        <p className="p-8 text-center text-sm text-muted-foreground">
          No messages yet
        </p>
      ) : (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 py-4">
          {messages.map((message) => (
            <Message
              key={message.id}
              message={message}
              quoted={
                message.replyTo === undefined
                  ? undefined
                  : byId.get(message.replyTo)
              }
              topic={topic}
            />
          ))}
        </div>
      )}
    </div>
  );
}
