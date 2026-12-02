import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/app";
import { useDzhura } from "@/shared/store";

const send = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  useDzhura.setState(useDzhura.getInitialState());
  window.dzhura = {
    send,
    openFile: vi.fn(),
    dropFile: vi.fn(),
    pickFile: vi.fn(),
    restart: vi.fn(),
    onEvent: vi.fn(() => () => {}),
  };
});

function seed() {
  const { apply } = useDzhura.getState();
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
