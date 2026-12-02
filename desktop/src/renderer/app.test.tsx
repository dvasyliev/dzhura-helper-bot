import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/app";
import { useDzhura } from "@/shared/store";
import { fakeApi } from "./shared/fake-api";

const send = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  useDzhura.setState(useDzhura.getInitialState());
  window.dzhura = fakeApi({ send });
});

function seed() {
  const { apply } = useDzhura.getState();
  apply({ type: "process", state: "running", local: false });
  apply({
    type: "history",
    messages: [{ id: 1, date: 1, from: "bot", html: "chat hello" }],
  });
  apply({
    type: "topics",
    topics: [
      {
        key: "book-a",
        name: "Book A",
        book: true,
        messages: [{ id: 50, date: 5, from: "bot", html: "book message" }],
      },
      {
        key: "karaoke",
        name: "Karaoke",
        book: false,
        messages: [
          {
            id: 60,
            date: 6,
            from: "bot",
            html: "song",
            buttons: [[{ text: "Again", data: "again" }]],
          },
        ],
      },
    ],
  });
}

describe("App", () => {
  it("renders the sidebar shell with its main area", () => {
    const { container } = render(<App />);

    expect(
      container.querySelector('[data-slot="sidebar-wrapper"]'),
    ).not.toBeNull();
    expect(container.querySelector("main")).not.toBeNull();
  });

  it("subscribes to the window events once", () => {
    const { rerender } = render(<App />);
    rerender(<App />);

    expect(window.dzhura.onEvent).toHaveBeenCalledTimes(1);
  });

  it("tells main it is ready after subscribing, so a reload gets the chat again", () => {
    const order: string[] = [];
    vi.mocked(window.dzhura.onEvent).mockImplementation(() => {
      order.push("subscribe");
      return () => {};
    });
    vi.mocked(window.dzhura.ready).mockImplementation(() =>
      order.push("ready"),
    );
    render(<App />);
    expect(order).toEqual(["subscribe", "ready"]);
  });

  it("remembers whether the sidebar is collapsed", () => {
    localStorage.setItem("sidebar-open", "false");
    const { container, unmount } = render(<App />);
    const sidebar = () => container.querySelector('[data-slot="sidebar"]');
    expect(sidebar()?.getAttribute("data-state")).toBe("collapsed");

    fireEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(sidebar()?.getAttribute("data-state")).toBe("expanded");
    expect(localStorage.getItem("sidebar-open")).toBe("true");
    unmount();
    localStorage.clear();
  });

  it("choosing a book shows its messages and hides the input field", () => {
    seed();
    render(<App />);
    expect(screen.getByText("chat hello")).toBeTruthy();
    expect(screen.getByTestId("composer-slot")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Book A" }));

    expect(screen.getByText("book message")).toBeTruthy();
    expect(screen.queryByText("chat hello")).toBeNull();
    expect(screen.queryByTestId("composer-slot")).toBeNull();
  });

  it("a button in a topic sends the press with topic: key", () => {
    seed();
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Karaoke videos" }));

    fireEvent.click(screen.getByRole("button", { name: "Again" }));

    expect(send).toHaveBeenCalledWith({
      type: "press",
      messageId: 60,
      data: "again",
      topic: "karaoke",
    });
  });
});
