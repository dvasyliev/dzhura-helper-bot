---
paths:
  - "desktop/**"
---

# Structure in Electron

How `structure.md` applies to the desktop app in `desktop/`. Paths below start at `desktop/src/`.

- **Processes:** `main/` holds the code that uses Node and Electron; `preload/` is the bridge, the only API the window gets; `renderer/` is the React window, browser code only; `shared/` holds types and pure code both sides use, such as the IPC message shapes.
- **Units:** inside `renderer/` and inside `main/`, one folder per unit (`renderer/<unit>/`, `main/<unit>/`) with that process's own shared code beside them in `renderer/shared/` and `main/shared/`, as `structure.md` says. `src/shared/` is another thing: code both processes use. A unit's public entry is its `index.ts`; other units import only it.
- **Preload:** exposes one object through `contextBridge.exposeInMainWorld`, one function per channel. Never expose `ipcRenderer` itself.
- **Imports:** `shared/` imports nothing from `main/`, `preload/` or `renderer/`.
- **Dependencies:** `desktop/package.json` holds only `devDependencies`, since everything is bundled, and lists every package desktop code imports, the validation library included.
- **Tests:** a unit test sits next to its file (`<name>.test.ts`, `<name>.test.tsx` in the window).
