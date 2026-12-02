import {
  memo,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import type { MirrorMessage } from "../../../../src/lib/mirror/protocol";
import { cn } from "cn";
import { htmlToText, linkParts, openExternal, safeHtml } from "./html";
import { Keyboard } from "./keyboard";
import { Files } from "./media";

const TIME = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
});

/** The bot's HTML through the allow-list; a link opens outside the window, a spoiler shows on click. */
function BotText({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current?.replaceChildren(safeHtml(html));
  }, [html]);

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest("a[href]");
    if (link) {
      event.preventDefault();
      openExternal(link.getAttribute("href") ?? "");
      return;
    }
    event.target.closest(".tg-spoiler")?.setAttribute("data-revealed", "");
  };
  // A link is a real <a>, which the keyboard already opens through a click; a spoiler (focusable) needs Enter and Space.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    const spoiler = event.target.closest(".tg-spoiler");
    if (!spoiler) return;
    event.preventDefault(); // Space would scroll the list
    spoiler.setAttribute("data-revealed", "");
  };

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- the clicks come from the <a> and spoiler elements inside
    <div
      ref={ref}
      className="message-html"
      onClick={onClick}
      onKeyDown={onKeyDown}
    />
  );
}

/** The owner's text as plain text, with its links clickable and opened outside the window like the bot's. */
function OwnerText({ text }: { text: string }) {
  return (
    <p className="break-words whitespace-pre-wrap">
      {linkParts(text).map(({ text: part, href }, i) =>
        href === undefined ? (
          part
        ) : (
          <a
            key={i}
            href={href}
            className="underline"
            onClick={(event) => {
              event.preventDefault();
              openExternal(href);
            }}
          >
            {part}
          </a>
        ),
      )}
    </p>
  );
}

function plainText(message: MirrorMessage): string {
  if (message.html !== undefined) return htmlToText(message.html);
  return message.text ?? "";
}

/** The first line of the quoted message, or its first file when it has no text. */
function quoteLine(quoted: MirrorMessage): string {
  const line = plainText(quoted)
    .split("\n")
    .find((l) => l.trim() !== "");
  return line?.trim() ?? quoted.files?.[0]?.name ?? "Message";
}

function Quote({ quoted }: { quoted: MirrorMessage }) {
  return (
    <div
      data-testid="reply-quote"
      className="mb-1.5 border-l-2 border-current/40 pl-2 text-sm opacity-80"
    >
      <div className="truncate">{quoteLine(quoted)}</div>
    </div>
  );
}

function DeviceMark({ via }: { via: "phone" | "mac" }) {
  return (
    <span title={via === "mac" ? "Sent from your Mac" : "Sent from your phone"}>
      <span aria-hidden>{via === "mac" ? "💻" : "📱"}</span>
      <span className="sr-only">
        {via === "mac" ? "Sent from your Mac" : "Sent from your phone"}
      </span>
    </span>
  );
}

/**
 * One chat message: the bot's on the left, the owner's on the right with a mark for the device it came from.
 * `quoted` is the message this one replies to; `topic` the library topic it belongs to (none in the chat).
 */
export const Message = memo(function Message({
  message,
  quoted,
  topic,
}: {
  message: MirrorMessage;
  quoted?: MirrorMessage;
  topic?: string;
}) {
  const owner = message.from === "owner";
  const time = new Date(message.date * 1000);
  return (
    <div
      data-slot="message"
      data-side={owner ? "right" : "left"}
      className={cn("flex flex-col gap-1", owner ? "items-end" : "items-start")}
    >
      <div
        className={cn(
          "flex max-w-[min(36rem,85%)] min-w-0 flex-col gap-2 rounded-2xl px-3 py-2 text-[0.9375rem] leading-relaxed",
          owner
            ? "rounded-br-md bg-primary text-primary-foreground"
            : "rounded-bl-md bg-muted text-foreground",
        )}
      >
        {quoted && <Quote quoted={quoted} />}
        {message.files && message.files.length > 0 && (
          <Files files={message.files} />
        )}
        {message.html !== undefined && <BotText html={message.html} />}
        {message.text !== undefined && <OwnerText text={message.text} />}
        <div className="flex items-center justify-end gap-1.5 text-xs opacity-70">
          {message.edited && <span>edited</span>}
          {owner && message.via !== undefined && (
            <DeviceMark via={message.via} />
          )}
          <time className="tabular-nums" dateTime={time.toISOString()}>
            {TIME.format(time)}
          </time>
        </div>
      </div>
      {message.buttons && message.buttons.length > 0 && (
        <div className="w-full max-w-[min(36rem,85%)]">
          <Keyboard
            buttons={message.buttons}
            messageId={message.id}
            topic={topic}
          />
        </div>
      )}
    </div>
  );
});
