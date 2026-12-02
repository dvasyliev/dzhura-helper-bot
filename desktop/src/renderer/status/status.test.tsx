import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WindowEvent } from "../../shared/types";
import { useDzhura } from "@/shared/store";
import { CrashPanel } from "./crash-panel";
import { StatusLine } from "./status-line";
import { fakeApi } from "../shared/fake-api";

const restart = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  useDzhura.setState(useDzhura.getInitialState());
  window.dzhura = fakeApi({ restart });
});

const apply = (e: WindowEvent) => act(() => useDzhura.getState().apply(e));
const statusText = () => screen.getByRole("status").textContent;

describe("StatusLine", () => {
  it("shows the process state and cloud or local Bot API", () => {
    render(<StatusLine />);
    expect(statusText()).toMatch(/starting/i);

    apply({ type: "process", state: "running", local: false });
    expect(statusText()).toMatch(/running.*cloud/i);

    apply({ type: "process", state: "running", local: true });
    expect(statusText()).toMatch(/local/i);

    apply({ type: "process", state: "taken-over", local: false });
    expect(statusText()).toMatch(/taken over by npm start/i);

    apply({ type: "process", state: "stopped", local: false });
    expect(statusText()).toMatch(/stopped/i);
  });
});

describe("CrashPanel", () => {
  it("crashed shows the log lines and Restart calls api.restart", () => {
    render(<CrashPanel />);
    apply({
      type: "process",
      state: "crashed",
      local: false,
      log: ["boot ok", "Error: boom"],
    });

    expect(screen.getByText(/Error: boom/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));

    expect(restart).toHaveBeenCalledTimes(1);
  });

  it("Restart is disabled after a click until the state changes", () => {
    render(<CrashPanel />);
    apply({ type: "process", state: "crashed", local: false });
    const button = () => screen.getByRole("button", { name: "Restart" });

    fireEvent.click(button());
    fireEvent.click(button());
    expect(restart).toHaveBeenCalledTimes(1);
    expect(button().hasAttribute("disabled")).toBe(true);

    apply({ type: "process", state: "crashed", local: false, log: ["again"] });
    expect(button().hasAttribute("disabled")).toBe(false);
  });

  it("is hidden while the bot runs", () => {
    render(<CrashPanel />);
    apply({ type: "process", state: "running", local: false });

    expect(screen.queryByRole("button", { name: "Restart" })).toBeNull();
  });
});
