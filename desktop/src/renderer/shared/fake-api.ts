import { vi } from "vitest";
import type { DzhuraApi } from "../../shared/types";

/** A `window.dzhura` for tests: every function a mock; `over` sets the ones a test checks. */
export function fakeApi(over: Partial<DzhuraApi> = {}): DzhuraApi {
  return {
    send: vi.fn(),
    dropFile: vi.fn(),
    pickFile: vi.fn(),
    openFile: vi.fn(),
    restart: vi.fn(),
    ready: vi.fn(),
    onEvent: vi.fn(() => () => {}),
    ...over,
  };
}
