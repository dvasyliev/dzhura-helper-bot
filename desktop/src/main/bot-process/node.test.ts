import { beforeEach, describe, expect, it, vi } from "vitest";

const readdir = vi.fn();
const access = vi.fn();
const run = vi.fn();
vi.mock("node:fs/promises", () => ({ readdir, access }));
vi.mock("./run", () => ({ run }));

const { findNode24 } = await import("./node");

const enoent = Object.assign(new Error("missing"), { code: "ENOENT" });

describe("findNode24", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    readdir.mockRejectedValue(enoent);
    access.mockRejectedValue(enoent);
  });

  it("picks the newest v24 under nvm", async () => {
    readdir.mockImplementation(async (dir: string) => {
      if (dir === "/h/.nvm/versions/node") {
        return ["v22.1.0", "v24.2.0", "v24.10.1", "v24.9.0"];
      }
      throw enoent;
    });
    access.mockResolvedValue(undefined);

    expect(await findNode24("/h")).toBe(
      "/h/.nvm/versions/node/v24.10.1/bin/node",
    );
  });

  it("looks under fnm when nvm has none", async () => {
    readdir.mockImplementation(async (dir: string) => {
      if (dir === "/h/.local/share/fnm/node-versions") return ["v24.3.0"];
      throw enoent;
    });
    access.mockResolvedValue(undefined);

    expect(await findNode24("/h")).toBe(
      "/h/.local/share/fnm/node-versions/v24.3.0/installation/bin/node",
    );
  });

  it("uses brew node@24, then /opt/homebrew/bin/node only if it is v24", async () => {
    access.mockImplementation(async (path: string) => {
      if (path === "/opt/homebrew/opt/node@24/bin/node") return;
      throw enoent;
    });
    expect(await findNode24("/h")).toBe("/opt/homebrew/opt/node@24/bin/node");

    access.mockImplementation(async (path: string) => {
      if (path === "/opt/homebrew/bin/node") return;
      throw enoent;
    });
    run.mockResolvedValueOnce("v22.5.0\n");
    expect(await findNode24("/h")).toBeUndefined();
    run.mockResolvedValueOnce("v24.1.0\n");
    expect(await findNode24("/h")).toBe("/opt/homebrew/bin/node");
    expect(run).toHaveBeenCalledWith("/opt/homebrew/bin/node", ["--version"]);
  });

  it("returns undefined when there is no Node 24", async () => {
    expect(await findNode24("/h")).toBeUndefined();
  });
});
