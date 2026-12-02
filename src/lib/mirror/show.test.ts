import { afterEach, describe, expect, it, vi } from "vitest";
import { setShowFiles, showFiles } from "./show.ts";

describe("showFiles", () => {
  afterEach(() => setShowFiles(undefined));

  it("does nothing until a function is set", () => {
    expect(() => showFiles(1, ["a.mp3"])).not.toThrow();
  });

  it("passes the message id and the paths to the function that was set", () => {
    const show = vi.fn();
    setShowFiles(show);
    showFiles(7, ["a.mp3", "b.mp3"]);
    expect(show).toHaveBeenCalledWith(7, ["a.mp3", "b.mp3"]);
  });

  it("does nothing again after the function is cleared", () => {
    const show = vi.fn();
    setShowFiles(show);
    setShowFiles(undefined);
    showFiles(7, ["a.mp3"]);
    expect(show).not.toHaveBeenCalled();
  });
});
