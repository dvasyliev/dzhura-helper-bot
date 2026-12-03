#!/usr/bin/env bash
# Tells Claude the project state when a session starts.
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0

echo "Project state at session start:"

# The dev server port: the `port` in .claude/harness.json (PORT if set); none without a dev server.
port=$(jq -r '.port // empty' .claude/harness.json 2>/dev/null)
[ -n "$port" ] && port=${PORT:-$port}

# Warn if packages are not installed.
installed=true
if [ -f package.json ] && [ ! -d node_modules ]; then
  echo "- WARNING: dependencies are not installed. Install them first."
  installed=false
fi
if [ -f pyproject.toml ] && [ ! -d .venv ]; then
  echo "- WARNING: Python dependencies are not installed (uv sync)."
  installed=false
fi
$installed && echo "- Dependencies: installed."

# The hooks run their checks on the Node version the project asks for; say which, or warn when it is not installed.
node_path=$(node --version 2>/dev/null)
. "$(dirname "$0")/node-version.sh"
if [ -n "$node_switched" ]; then
  echo "- Node: the hooks and checks run on $(node --version) from $node_switched; node on PATH is $node_path, so run tools in Bash as PATH=\"$node_switched:\$PATH\" <command>."
elif [ -n "$node_wanted" ] && [ -n "$node_path" ]; then
  case "${node_path#v}." in "$node_wanted."*) ;; *)
    echo "- WARNING: node on PATH is $node_path, the project asks for $node_wanted ($node_file), which nvm or fnm does not have. Hooks and checks run on $node_path."
  esac
fi

# Warn if a dev server already runs, so Claude does not start a second one.
if [ -n "$port" ]; then
  if nc -z localhost "$port" >/dev/null 2>&1; then
    echo "- WARNING: a dev server is already running on port $port. Do not start another one."
  else
    echo "- Dev server: port $port is free."
  fi
fi

# In `user` scope the harness skills live in ~/.claude/skills: name the ones this machine lacks.
if [ "$(jq -r '.skillsScope // empty' .claude/harness.json 2>/dev/null)" = user ]; then
  missing=$(jq -r '.skills[]?' .claude/harness.json | while read -r skill; do [ -d "$HOME/.claude/skills/$skill" ] || echo "$skill"; done | paste -sd, - | sed 's/,/, /g')
  [ -n "$missing" ] && echo "- WARNING: harness skills missing on this machine: $missing; run /codebase-harness:update."
fi

# Count uncommitted changes, so Claude does not overwrite them.
changed=$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')
echo "- Uncommitted files: $changed. Do not discard or overwrite them."

exit 0
