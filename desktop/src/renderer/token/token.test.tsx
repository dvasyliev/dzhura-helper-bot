import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WindowEvent } from "../../shared/types";
import { useDzhura } from "@/shared/store";
import { fakeApi } from "../shared/fake-api";
import { PairingCode, TokenForm } from "./index";

const saveToken = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  useDzhura.setState(useDzhura.getInitialState());
  window.dzhura = fakeApi({ saveToken });
});
const apply = (e: WindowEvent) => act(() => useDzhura.getState().apply(e));

describe("TokenForm", () => {
  it("shows only when the bot needs a token, with one password field", () => {
    const { container } = render(<TokenForm />);
    expect(container.querySelector("form")).toBeNull();
    apply({
      type: "process",
      state: "crashed",
      local: false,
      needsToken: true,
    });
    const input = screen.getByLabelText("Bot token") as HTMLInputElement;
    expect(input.type).toBe("password");
  });

  it("saves the token and clears the field; an error shows in place", async () => {
    saveToken.mockResolvedValueOnce({ ok: false, error: "Could not save" });
    render(<TokenForm />);
    apply({
      type: "process",
      state: "crashed",
      local: false,
      needsToken: true,
    });
    const input = screen.getByLabelText("Bot token") as HTMLInputElement;
    fireEvent.change(input, { target: { value: " 1:abc " } });
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect(saveToken).toHaveBeenCalledWith("1:abc");
    expect(screen.getByRole("alert").textContent).toBe("Could not save");

    saveToken.mockResolvedValueOnce({ ok: true });
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect(input.value).toBe("");
  });
});

describe("PairingCode", () => {
  it("shows the command while a code is set and hides when it is cleared", () => {
    render(<PairingCode />);
    apply({ type: "pairing", code: "k3j9" });
    expect(screen.getByText("/start k3j9")).toBeTruthy();
    apply({ type: "pairing" });
    expect(screen.queryByText(/\/start/)).toBeNull();
  });
});
