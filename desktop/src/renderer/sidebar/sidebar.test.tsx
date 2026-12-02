import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { MirrorTopic } from "../../../../src/lib/mirror/protocol";
import { SidebarProvider } from "@/shared/ui/sidebar";
import { useDzhura } from "@/shared/store";
import { AppSidebar } from "./sidebar";

const topic = (key: string, name: string, book = false): MirrorTopic => ({
  key,
  name,
  book,
  messages: [],
});

beforeEach(() => {
  useDzhura.setState(useDzhura.getInitialState());
  useDzhura.getState().apply({
    type: "topics",
    topics: [
      topic("zeta", "Zeta book", true),
      topic("karaoke", "Karaoke", false),
      topic("alpha", "alpha book", true),
      topic("audio-summary", "Audio", false),
      topic("summary", "Summary", false),
    ],
  });
});

function renderSidebar() {
  return render(
    <SidebarProvider>
      <AppSidebar />
    </SidebarProvider>,
  );
}

describe("AppSidebar", () => {
  it("lists Джура, the three fixed topics in order, then Books sorted by name", () => {
    const { container } = renderSidebar();

    const labels = Array.from(
      container.querySelectorAll('[data-sidebar="menu-button"]'),
    ).map((el) => el.textContent);
    expect(labels).toEqual([
      "Джура",
      "YouTube summary",
      "Audio summary",
      "Karaoke videos",
      "alpha book",
      "Zeta book",
    ]);
    expect(screen.getByText("Books")).toBeTruthy();
  });

  it("highlights the selected entry and selects on click", () => {
    renderSidebar();
    const current = (name: string) =>
      screen.getByRole("button", { name }).getAttribute("aria-current");
    expect(current("Джура")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Zeta book" }));

    expect(useDzhura.getState().selected).toBe("zeta");
    expect(current("Zeta book")).toBe("true");
    expect(current("Джура")).toBeNull();
  });
});
