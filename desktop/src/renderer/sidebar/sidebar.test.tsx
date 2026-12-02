import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

function renderSidebar(defaultOpen = true) {
  return render(
    <SidebarProvider defaultOpen={defaultOpen}>
      <AppSidebar />
    </SidebarProvider>,
  );
}

describe("AppSidebar", () => {
  it("lists Chat with agent, the three fixed topics in order, then Books sorted by name", () => {
    const { container } = renderSidebar();

    const labels = Array.from(
      container.querySelectorAll(
        '[data-sidebar="content"] [data-sidebar="menu-button"]',
      ),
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

  it("puts the logo in a menu row, the same size as an entry icon", () => {
    const { container } = renderSidebar();

    const header = container.querySelector('[data-sidebar="header"]');
    const row = header?.querySelector('[data-sidebar="menu-button"]');
    expect(row?.tagName).not.toBe("BUTTON");
    const logo = row?.querySelector("img");
    expect(logo?.getAttribute("alt")).toBe("Джура");
    const entry = container.querySelector(
      '[data-sidebar="content"] [data-sidebar="menu-button"]',
    );
    // The shadcn button sizes its svg icons to size-4.
    expect(entry?.className).toContain("[&_svg]:size-4");
    expect(logo?.classList.contains("size-4")).toBe(true);
  });

  it("collapses to an icon rail", () => {
    const { container } = renderSidebar(false);

    const sidebar = container.querySelector('[data-slot="sidebar"]');
    expect(sidebar?.getAttribute("data-collapsible")).toBe("icon");
  });

  it("shows an entry's name in a tooltip in the rail", async () => {
    const { baseElement } = renderSidebar(false);

    // Base UI opens a tooltip on keyboard focus.
    fireEvent.keyDown(document.body, { key: "Tab" });
    fireEvent.focus(screen.getByRole("button", { name: "Zeta book" }));

    await waitFor(() =>
      expect(
        baseElement.querySelector('[data-slot="tooltip-content"]')?.textContent,
      ).toBe("Zeta book"),
    );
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
