---
paths:
  - ".claude/skills/**"
  - ".claude/agents/**"
---

<!-- Written by the codebase-harness plugin. Change it with /codebase-harness:setup; edits here are merged on update. -->

# Skills and subagents

Before creating, changing or splitting a skill or a subagent, fetch the full current page from the Claude Code docs (WebFetch or `curl -sL`; each page is plain markdown). Read whole pages, not Context7 snippets: snippets drop rows of the frontmatter tables and the limits, such as the 1024 characters of a skill's description. Never guess a frontmatter field or how a skill or subagent is invoked.

| Page | When |
| --- | --- |
| https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices.md | A skill: writing it, patterns, frontmatter, the checklist before sharing |
| https://code.claude.com/docs/en/skills.md | A skill in Claude Code: frontmatter fields, invocation, permissions, `skillOverrides` |
| https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview.md | A skill: loading levels, files, security |
| https://code.claude.com/docs/en/sub-agents.md | A subagent: frontmatter, scopes, models, tools, permissions |
| https://code.claude.com/docs/en/agents.md | Choosing between subagents, agent teams and workflows |
| https://code.claude.com/docs/en/agent-teams.md | Agent teams |

Any other Claude Code page (hooks, settings, plugins): https://code.claude.com/docs/llms.txt lists them all.
