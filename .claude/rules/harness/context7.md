<!-- Written by the codebase-harness plugin. Change it with /codebase-harness:setup; edits here are merged on update. -->

# Context7

Before answering from memory about a library, framework, SDK, API, CLI tool or cloud service (its syntax, options, setup, a migration between versions, an error it raises), read its current docs with the Context7 MCP tools. Your training data may be out of date, even for well-known ones.

1. `resolve-library-id` with the library's name and what you need from its docs; skip it when you already have an id in `/org/project` form. Pick the exact name match; use a version-specific id when the project pins a version.
2. `query-docs` with that id, one concept per call. A question about several concepts gets one call each, unless it is about how they work together.
3. Answer from what the docs say.

Not for code that uses no library: refactoring, debugging or reviewing your own logic, or general programming questions.
