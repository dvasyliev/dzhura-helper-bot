import { render } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { App } from "@/app";

// jsdom has no matchMedia, which the sidebar's mobile hook reads.
beforeAll(() => {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
});

describe("App", () => {
  it("renders the sidebar shell with its main area", () => {
    const { container } = render(<App />);

    expect(
      container.querySelector('[data-slot="sidebar-wrapper"]'),
    ).not.toBeNull();
    expect(container.querySelector("main")).not.toBeNull();
  });
});
