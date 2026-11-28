# Sourced by the hooks from the project folder: puts the Node version the project asks for (.nvmrc, else
# .node-version) first on PATH, when the node on PATH is another one and that version is installed with nvm or fnm.
# volta and mise switch through their shims and need nothing here. Sets node_wanted to the version asked for,
# and node_switched to the bin folder it put on PATH, if any.
# Only a plain version (24, v24.18, 24.18.1) is matched, whole parts at a time; aliases and ranges are skipped.

node_wanted=""
node_switched=""
for node_file in .nvmrc .node-version; do
  [ -f "$node_file" ] || continue
  node_wanted=$(head -n 1 "$node_file" | tr -d '\r ')
  node_wanted=${node_wanted#v}
  break
done
if printf '%s' "$node_wanted" | grep -Eq '^[0-9]+(\.[0-9]+){0,2}$'; then
  node_have=$(node --version 2>/dev/null)
  case "${node_have#v}." in
  "$node_wanted."*) ;;
  *)
    # The newest install that matches, from nvm's or fnm's folder.
    for node_bin in $(
      ls -d "${NVM_DIR:-$HOME/.nvm}/versions/node/v$node_wanted"*/bin \
        "${FNM_DIR:-$HOME/.local/share/fnm}/node-versions/v$node_wanted"*/installation/bin 2>/dev/null |
        awk -F/ -v w="$node_wanted" '{ for (i = 1; i <= NF; i++) if ($i ~ /^v[0-9]/) v = substr($i, 2); if ((v ".") ~ ("^" w "\\.")) print v "\t" $0 }' |
        sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1 | cut -f2
    ); do
      [ -x "$node_bin/node" ] && PATH="$node_bin:$PATH" && export PATH && node_switched="$node_bin"
    done
    ;;
  esac
else
  node_wanted=""
fi
