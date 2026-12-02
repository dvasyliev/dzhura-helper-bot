import { act, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import type * as Sonner from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WindowEvent } from "../../shared/types";
import { useDzhura } from "@/shared/store";
import { CrashPanel } from "./crash-panel";
import { StatusLine } from "./status-line";
import { Toasts } from "./toasts";
import { fakeApi } from "../shared/fake-api";

vi.mock("sonner", async (importOriginal) => ({
  ...(await importOriginal<typeof Sonner>()),
  toast: vi.fn(),
}));

const restart = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  useDzhura.setState(useDzhura.getInitialState());
  window.dzhura = fakeApi({ restart });
});

afterEach(() => {
  vi.useRealTimers();
});

const apply = (e: WindowEvent) => act(() => useDzhura.getState().apply(e));
const statusText = () => screen.getByRole("status").textContent;

describe("StatusLine", () => {
  it('shows "No connection" on status offline', () => {
    render(<StatusLine />);
    apply({ type: "process", state: "running", local: false });
    apply({ type: "status", status: "offline" });

    expect(statusText()).toMatch(/no connection/i);
  });

  it("a bot that starts normally says Running, with no status event", () => {
    render(<StatusLine />);

    apply({ type: "process", state: "running", local: false });

    expect(statusText()).toMatch(/running/i);
    expect(statusText()).not.toMatch(/no connection/i);
  });

  it("a restart clears a stale No connection", () => {
    useDzhura.setState({ status: "offline" }); // left over from the last run
    render(<StatusLine />);

    apply({ type: "process", state: "starting", local: false });
    apply({ type: "process", state: "running", local: false });

    expect(statusText()).toMatch(/running/i);
  });

  it("shows the process state and cloud or local Bot API", () => {
    render(<StatusLine />);
    apply({ type: "process", state: "starting", local: false });
    expect(statusText()).toMatch(/starting/i);

    apply({ type: "status", status: "running" });
    apply({ type: "process", state: "running", local: false });
    expect(statusText()).toMatch(/cloud/i);

    apply({ type: "process", state: "running", local: true });
    expect(statusText()).toMatch(/local/i);

    apply({ type: "process", state: "taken-over", local: false });
    expect(statusText()).toMatch(/taken over by npm start/i);

    apply({ type: "process", state: "stopped", local: false });
    expect(statusText()).toMatch(/stopped/i);
  });

  it("shows typing… for 5 seconds after a chat action", () => {
    vi.useFakeTimers();
    render(<StatusLine />);
    apply({ type: "process", state: "running", local: false });
    apply({ type: "status", status: "running" });

    apply({ type: "typing", action: "typing" });
    expect(statusText()).toMatch(/typing…/);

    act(() => vi.advanceTimersByTime(4_900));
    expect(statusText()).toMatch(/typing…/);

    act(() => vi.advanceTimersByTime(200));
    expect(statusText()).not.toMatch(/typing…/);
  });
});

describe("Toasts", () => {
  it("a plain toast shows for 3 seconds", () => {
    render(<Toasts />);

    apply({ type: "toast", text: "Saved", alert: false });

    expect(toast).toHaveBeenCalledWith(
      "Saved",
      expect.objectContaining({ duration: 3000 }),
    );
    expect(useDzhura.getState().notices).toEqual([]);
  });

  it("an alert toast needs OK", async () => {
    render(<Toasts />);

    apply({ type: "toast", text: "Disk is full", alert: true });

    expect(await screen.findByText("Disk is full")).toBeTruthy();
    expect(toast).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "OK" }));

    expect(useDzhura.getState().notices).toEqual([]);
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
