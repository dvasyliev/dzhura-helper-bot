---
paths:
  - "app/**"
  - "components/**"
  - "lib/**"
  - "src/**"
  - "desktop/**"
---

<!-- Written by the codebase-harness plugin. Change it with /codebase-harness:setup; edits here are merged on update. -->

# Skills (React)

Invoke each skill before writing the code it covers:

- `vercel-react-best-practices`: any new or changed component, hook or data loading.
- `vercel-composition-patterns`: a component with variants, slots or many props.
- `frontend-design`: a new or changed screen.
- `shadcn`: a UI component, when `.claude/skills/shadcn` or `~/.claude/skills/shadcn` exists.
- `web-design-guidelines`: reviewing a screen before calling a task done.

## Screens

For a task that builds or changes a screen, before writing its components:

- Invoke the `frontend-design` skill with a one-line brief: the product, its audience and the look to aim for (a reference app or site).
- Invoke the `shadcn` skill when `.claude/skills/shadcn` or `~/.claude/skills/shadcn` exists.
- Follow the `vercel-react-best-practices` and `vercel-composition-patterns` skills.

After, review the screen with the `web-design-guidelines` skill, then check it in the browser or the app.
