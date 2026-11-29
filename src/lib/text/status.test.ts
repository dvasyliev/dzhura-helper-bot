import { describe, expect, it } from "vitest";
import { jobName } from "./status.ts";

describe("jobName", () => {
  it("joins what is made and the title as the status does", () => {
    expect(jobName("Karaoke Music (EN)", "A — B")).toBe(
      "Karaoke Music (EN) - A — B",
    );
  });

  it("is only what is made when there is no title", () => {
    expect(jobName("Video Description")).toBe("Video Description");
  });
});
