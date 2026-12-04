---
paths:
  - "desktop/**"
---

<!-- Written by the codebase-harness plugin. Change it with /codebase-harness:setup; edits here are merged on update. -->

# Skills (Electron)

- `electron`: checking a change in the app window.

To check a change, start the app with `npm run app:dev` in the background and drive its window with the `electron` skill, connecting with `npx -y agent-browser@0.43.0 connect 9333`; run every `agent-browser` command through `npx -y agent-browser@0.43.0`. Confirm each `- expect:` outcome of the plan.
