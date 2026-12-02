import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Entry } from "../shared/types";
import { App } from "@/app";
import { useDzhura } from "@/shared/store";
import { fakeApi } from "./shared/fake-api";

const select = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  useDzhura.setState(useDzhura.getInitialState());
  window.dzhura = fakeApi({ select });
});

const ENTRIES: Entry[] = [
  { hash: "42", title: "🤖 Chat with agent", section: "bot" },
  { hash: "-1001_438", title: "📝 YouTube summary", section: "topics" },
  { hash: "-1001_22", title: "📚 Seth Godin — The Dip", section: "books" },
];

const showChats = (open?: string) =>
  act(() =>
    useDzhura.getState().apply({ type: "chats", entries: ENTRIES, open }),
  );

describe("App", () => {
  it("subscribes to main's events, then tells main it is ready", () => {
    const order: string[] = [];
    window.dzhura = fakeApi({
      onEvent: vi.fn(() => {
        order.push("onEvent");
        return () => {};
      }),
      ready: vi.fn(() => order.push("ready")),
    });
    render(<App />);
    expect(order).toEqual(["onEvent", "ready"]);
  });

  it("before the bot reports, says the chats come once it is up", () => {
    render(<App />);
    expect(screen.getByText("The chats show once the bot is up.")).toBeTruthy();
  });

  it("lists the chats by section and marks the open one", () => {
    render(<App />);
    showChats("-1001_438");
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(
      ENTRIES.map((e) => e.title),
    );
    expect(screen.getByText("Library")).toBeTruthy();
    expect(screen.getByText("Books")).toBeTruthy();
    const open = screen.getByRole("button", { name: "📝 YouTube summary" });
    expect(open.getAttribute("aria-current")).toBe("true");
  });

  it("a click asks main to open that chat", () => {
    render(<App />);
    showChats("42");
    fireEvent.click(
      screen.getByRole("button", { name: "📚 Seth Godin — The Dip" }),
    );
    expect(select).toHaveBeenCalledWith("-1001_22");
  });
});
