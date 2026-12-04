import { vi } from "vitest";
import type { DzhuraApi } from "../../shared/types";

/** A `window.dzhura` for tests: every function a mock; `over` sets the ones a test checks. */
export function fakeApi(over: Partial<DzhuraApi> = {}): DzhuraApi {
  return {
    select: vi.fn(),
    restart: vi.fn(),
    ready: vi.fn(),
    tokenStatus: vi.fn(async () => ({ stored: false })),
    saveToken: vi.fn(async () => ({ ok: true as const })),
    onEvent: vi.fn(() => () => {}),
    ...over,
  };
}
