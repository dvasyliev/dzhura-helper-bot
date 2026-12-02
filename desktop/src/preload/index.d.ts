import type { DzhuraApi } from "../shared/types";

declare global {
  interface Window {
    dzhura: DzhuraApi;
  }
}
