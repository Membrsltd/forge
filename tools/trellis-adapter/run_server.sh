#!/usr/bin/env bash
#
# Starts the TRELLIS adapter server.
#
# Every path here used to be absolute and begin with one developer's home
# directory, which meant the script could only ever run on that one machine and
# published that account name in a public repository. Paths are now derived from
# this script's own location, and anything machine-specific is an environment
# variable with a sensible default.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Where the TRELLIS checkout lives. No default can be right for everyone, so
# say what is missing rather than failing later with a confusing import error.
export TRELLIS_REPO="${TRELLIS_REPO:-$HOME/TRELLIS.2}"
if [ ! -d "$TRELLIS_REPO" ]; then
  printf 'TRELLIS_REPO does not exist: %s\n' "$TRELLIS_REPO" >&2
  printf 'Set it to your TRELLIS checkout, for example:\n' >&2
  printf '  TRELLIS_REPO=/path/to/TRELLIS.2 %s\n' "${BASH_SOURCE[0]}" >&2
  exit 1
fi

# WSL keeps its GPU libraries here. Harmless to prepend elsewhere, but only
# added when the directory is actually present.
if [ -d /usr/lib/wsl/lib ]; then
  export LD_LIBRARY_PATH="/usr/lib/wsl/lib:${LD_LIBRARY_PATH:-}"
fi

export ATTN_BACKEND="${ATTN_BACKEND:-sdpa}"
export SPARSE_ATTN_BACKEND="${SPARSE_ATTN_BACKEND:-naive}"

# The interpreter that runs TRELLIS itself. Override when it lives in a conda
# environment or virtualenv that is not on PATH.
TRELLIS_PYTHON="${TRELLIS_PYTHON:-$(command -v python3 || command -v python)}"
if [ -z "$TRELLIS_PYTHON" ]; then
  printf 'No python3 on PATH. Set TRELLIS_PYTHON to your interpreter.\n' >&2
  exit 1
fi

if [ -n "${TRELLIS_CMD:-}" ]; then
  CLEAN_CMD="${TRELLIS_CMD//$'\n'/ }"
  CLEAN_CMD="${CLEAN_CMD//$'\r'/ }"
  export TRELLIS_CMD="$CLEAN_CMD"
else
  export TRELLIS_CMD="$TRELLIS_PYTHON $HERE/trellis_cli.py --input {input} --output {output} --mode {mode} --model {model} --prompt \"{prompt}\""
fi

exec "$TRELLIS_PYTHON" "$HERE/server.py"
