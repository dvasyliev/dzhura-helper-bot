import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDzhura } from "@/shared/store";
import { Composer } from "./composer";
import { FileDrop } from "./file-drop";

const send = vi.fn();
const dropFile = vi.fn();
const pickFile = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  useDzhura.setState(useDzhura.getInitialState());
  const { apply } = useDzhura.getState();
  apply({ type: "process", state: "running", local: false });
  apply({
    type: "commands",
    commands: [
      { command: "karaoke", description: "Make a karaoke video" },
      { command: "audiobook", description: "Voice a book" },
    ],
  });
  window.dzhura = {
    send,
    openFile: vi.fn(),
    dropFile,
    pickFile,
    restart: vi.fn(),
    onEvent: vi.fn(() => () => {}),
  };
});

const input = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const type = (value: string) =>
  fireEvent.change(input(), { target: { value } });
const button = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

describe("Composer", () => {
  it("Enter sends the text and clears the field", () => {
    render(<Composer />);
    type("hello");

    fireEvent.keyDown(input(), { key: "Enter" });

    expect(send).toHaveBeenCalledWith({ type: "text", text: "hello" });
    expect(input().value).toBe("");
  });

  it("Shift+Enter does not send", () => {
    render(<Composer />);
    type("hello");

    fireEvent.keyDown(input(), { key: "Enter", shiftKey: true });

    expect(send).not.toHaveBeenCalled();
    expect(input().value).toBe("hello");
  });

  it("a blank text is not sent", () => {
    render(<Composer />);
    type("   \n ");

    fireEvent.keyDown(input(), { key: "Enter" });
    fireEvent.click(button("Send"));

    expect(send).not.toHaveBeenCalled();
  });

  it("the send button sends the text", () => {
    render(<Composer />);
    type("hi");

    fireEvent.click(button("Send"));

    expect(send).toHaveBeenCalledWith({ type: "text", text: "hi" });
  });

  it("choosing a command inserts /karaoke", () => {
    render(<Composer />);

    fireEvent.click(button("Commands"));
    fireEvent.click(screen.getByText("karaoke"));

    expect(input().value).toBe("/karaoke ");
    expect(screen.queryByText("audiobook")).toBeNull();
  });

  it("the paperclip asks main for a file", () => {
    render(<Composer />);

    fireEvent.click(button("Attach a file"));

    expect(pickFile).toHaveBeenCalledTimes(1);
  });

  it("dropping two files calls dropFile twice", () => {
    render(<FileDrop />);
    const a = new File(["a"], "a.epub");
    const b = new File(["b"], "b.pdf");

    fireEvent.drop(document.body, { dataTransfer: { files: [a, b] } });

    expect(dropFile).toHaveBeenCalledTimes(2);
    expect(dropFile).toHaveBeenNthCalledWith(1, a);
    expect(dropFile).toHaveBeenNthCalledWith(2, b);
  });

  it("dropping a file with a book selected sends it and shows the chat", () => {
    useDzhura.getState().apply({
      type: "topics",
      topics: [{ key: "book-a", name: "Book A", book: true, messages: [] }],
    });
    useDzhura.getState().select("book-a");
    render(<FileDrop />);
    const a = new File(["a"], "a.epub");

    fireEvent.drop(document.body, { dataTransfer: { files: [a] } });

    expect(dropFile).toHaveBeenCalledWith(a);
    expect(useDzhura.getState().selected).toBe("chat");
  });

  it("everything is disabled while the bot is not running", () => {
    useDzhura
      .getState()
      .apply({ type: "process", state: "stopped", local: false });
    render(
      <>
        <Composer />
        <FileDrop />
      </>,
    );
    const a = new File(["a"], "a.epub");

    fireEvent.drop(document.body, { dataTransfer: { files: [a] } });

    expect(input().disabled).toBe(true);
    for (const name of ["Send", "Commands", "Attach a file"]) {
      expect(button(name).disabled).toBe(true);
    }
    expect(dropFile).not.toHaveBeenCalled();
  });
});
