<!-- Written by the codebase-harness plugin. Change it with /codebase-harness:setup; edits here are merged on update. -->

# Environment variables

How to keep the env files:

- **Same variables, same order:** `.env.example` is the local env file (`.env.local` or `.env`) without values, under the same group comments. Change both in the change that adds, renames or removes a variable; the `env-sync` check compares only the names. A variable the project sets itself (in a `package.json` script or a test config) goes in neither.
- **Groups:** the variables of one provider sit together under one short comment: what the group is for and where its secrets come from. No comment per variable.
- **Names:** start with the provider's prefix, written as the provider writes it (`STRIPE_`, `UPSTASH_REDIS_`, `AI_GATEWAY_`); the app's own settings start with `APP_`. A name a library or the host reads by itself stays as it is. Never use a host's reserved prefix (`VERCEL_`, `CF_`).

## Secrets

Never read or edit a secret env file, print a secret or write it anywhere, or ask the user to paste one into the chat. A script that needs one loads it the way the project's code does. To change the local file, tell the user which lines to add, rename or remove.
