import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MirrorMessage } from "../../../../src/lib/mirror/protocol";
import { MessageList } from "./message-list";
import { Message } from "./message";
import { fakeApi } from "../shared/fake-api";
import { useDzhura } from "@/shared/store";

const send = vi.fn();
const openFile = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  window.dzhura = fakeApi({ send, openFile });
  useDzhura.setState(useDzhura.getInitialState());
  useDzhura
    .getState()
    .apply({ type: "process", state: "running", local: false });
});

const bot = (over: Partial<MirrorMessage> = {}): MirrorMessage => ({
  id: 1,
  date: 1_700_000_000,
  from: "bot",
  html: "Hello",
  ...over,
});

describe("Message", () => {
  it("a bot message with buttons calls api.send with the press and the message id", () => {
    render(
      <Message
        message={bot({
          id: 7,
          buttons: [
            [
              { text: "Yes", data: "yes" },
              { text: "No", data: "no" },
            ],
          ],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "No" }));

    expect(send).toHaveBeenCalledWith({
      type: "press",
      messageId: 7,
      data: "no",
    });
  });

  it("bot buttons are disabled while the bot is not running; link buttons are not", () => {
    useDzhura
      .getState()
      .apply({ type: "process", state: "crashed", local: false });
    render(
      <Message
        message={bot({
          buttons: [
            [
              { text: "Yes", data: "yes" },
              { text: "Docs", url: "https://x.dev" },
            ],
          ],
        })}
      />,
    );

    const yes = screen.getByRole("button", { name: "Yes" });
    expect(yes.hasAttribute("disabled")).toBe(true);
    fireEvent.click(yes);
    expect(send).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Docs" }).hasAttribute("disabled"),
    ).toBe(false);
  });

  it("links in the owner's text open outside the window; the rest stays plain text", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(
      <Message
        message={{
          id: 2,
          date: 1,
          from: "owner",
          text: "see https://x.dev/a?b=1. <b>not bold</b> tg://resolve?domain=x",
        }}
      />,
    );

    fireEvent.click(screen.getByRole("link", { name: "https://x.dev/a?b=1" }));
    expect(open).toHaveBeenCalledWith("https://x.dev/a?b=1", "_blank");
    expect(
      screen.getByRole("link", { name: "tg://resolve?domain=x" }),
    ).toBeTruthy();
    expect(screen.getByText(/<b>not bold<\/b>/)).toBeTruthy();
    expect(document.querySelector("b")).toBeNull();
  });

  it("a url button opens the link outside the window", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(
      <Message
        message={bot({ buttons: [[{ text: "Docs", url: "https://x.dev" }]] })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Docs" }));

    expect(open).toHaveBeenCalledWith("https://x.dev", "_blank");
    expect(send).not.toHaveBeenCalled();
  });

  it("an owner message from the Mac shows on the right with 💻", () => {
    const { container } = render(
      <Message
        message={{
          id: 2,
          date: 1,
          from: "owner",
          via: "mac",
          text: "hi there",
        }}
      />,
    );

    expect(
      container
        .querySelector('[data-slot="message"]')
        ?.getAttribute("data-side"),
    ).toBe("right");
    expect(screen.getByText("hi there")).toBeTruthy();
    expect(screen.getByText("💻")).toBeTruthy();
  });

  it("a bot message shows on the left without a device mark", () => {
    const { container } = render(<Message message={bot()} />);

    expect(
      container
        .querySelector('[data-slot="message"]')
        ?.getAttribute("data-side"),
    ).toBe("left");
    expect(screen.queryByText("💻")).toBeNull();
    expect(screen.queryByText("📱")).toBeNull();
  });

  it("a video file renders <video> with a dzhura-file:// src", () => {
    const { container } = render(
      <Message
        message={bot({
          files: [{ path: "/data/k/a.mp4", name: "a.mp4", kind: "video" }],
        })}
      />,
    );

    const video = container.querySelector("video");
    expect(video?.hasAttribute("controls")).toBe(true);
    expect(video?.getAttribute("src")).toBe(
      `dzhura-file://file/${encodeURIComponent("/data/k/a.mp4")}`,
    );
  });

  it("a document opens and shows in Finder; a phone-only file says so", () => {
    render(
      <Message
        message={bot({
          files: [
            { path: "/data/b.epub", name: "b.epub", kind: "document" },
            { path: "", name: "c.pdf", kind: "document" },
          ],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open b.epub" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Show b.epub in Finder" }),
    );

    expect(openFile).toHaveBeenNthCalledWith(1, "/data/b.epub", false);
    expect(openFile).toHaveBeenNthCalledWith(2, "/data/b.epub", true);
    expect(screen.getByText("c.pdf")).toBeTruthy();
    expect(screen.getByText("On your phone")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /c\.pdf/ })).toBeNull();
  });

  it("a link in a message opens outside the window", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(
      <Message message={bot({ html: '<a href="https://x.dev">go</a>' })} />,
    );

    fireEvent.click(screen.getByText("go"));

    expect(open).toHaveBeenCalledWith("https://x.dev", "_blank");
  });

  it("a spoiler stays hidden until it is clicked", () => {
    render(
      <Message message={bot({ html: "<tg-spoiler>secret</tg-spoiler>" })} />,
    );
    const spoiler = screen.getByText("secret");
    expect(spoiler.hasAttribute("data-revealed")).toBe(false);

    fireEvent.click(spoiler);

    expect(spoiler.hasAttribute("data-revealed")).toBe(true);
  });
});

describe("Message spoiler keyboard", () => {
  it("Enter on a focused spoiler reveals it", () => {
    render(
      <Message message={bot({ html: "<tg-spoiler>secret</tg-spoiler>" })} />,
    );
    const spoiler = screen.getByText("secret");
    expect(spoiler.getAttribute("tabindex")).toBe("0");

    fireEvent.keyDown(spoiler, { key: "Enter" });

    expect(spoiler.hasAttribute("data-revealed")).toBe(true);
  });
});

describe("MessageList", () => {
  it("a reply shows the quoted message's first line", () => {
    render(
      <MessageList
        messages={[
          bot({ id: 1, html: "First line<br>second line" }),
          { id: 2, date: 2, from: "owner", text: "answer", replyTo: 1 },
        ]}
      />,
    );

    const quote = screen.getByTestId("reply-quote");
    expect(quote.textContent).toContain("First line");
    expect(quote.textContent).not.toContain("second line");
  });
});
