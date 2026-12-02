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
  it("lists Chat with agent, the three fixed topics in order, then Books sorted by name", () => {
    const { container } = renderSidebar();

    const labels = Array.from(
      container.querySelectorAll('[data-sidebar="menu-button"]'),
    ).map((el) => el.textContent);
    expect(labels).toEqual([
      "Chat with agent",
      "YouTube summary",
      "Audio summary",
      "Karaoke videos",
      "alpha book",
      "Zeta book",
    ]);
    expect(screen.getByText("Books")).toBeTruthy();
  });

  it("shows the app logo and name in a header", () => {
    const { container } = renderSidebar();

    const header = container.querySelector('[data-sidebar="header"]');
    expect(header?.textContent).toBe("Джура");
    expect(header?.querySelector("img")?.getAttribute("alt")).toBe("Джура");
  });

  it("keeps the chat in its own group, apart from the topics", () => {
    const { container } = renderSidebar();

    const groups = container.querySelectorAll('[data-sidebar="group"]');
    expect(groups).toHaveLength(3);
    expect(groups[0]?.textContent).toBe("Chat with agent");
  });

  it("highlights the selected entry and selects on click", () => {
    renderSidebar();
    const current = (name: string) =>
      screen.getByRole("button", { name }).getAttribute("aria-current");
    expect(current("Chat with agent")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Zeta book" }));

    expect(useDzhura.getState().selected).toBe("zeta");
    expect(current("Zeta book")).toBe("true");
    expect(current("Chat with agent")).toBeNull();
  });
});
