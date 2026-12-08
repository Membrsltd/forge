#!/usr/bin/env bash
set -euo pipefail

export TRELLIS_REPO="${TRELLIS_REPO:-/home/rahul/TRELLIS.2}"
export LD_LIBRARY_PATH="/usr/lib/wsl/lib:${LD_LIBRARY_PATH:-}"
export ATTN_BACKEND="${ATTN_BACKEND:-sdpa}"
export SPARSE_ATTN_BACKEND="${SPARSE_ATTN_BACKEND:-naive}"

if [ -n "${TRELLIS_CMD:-}" ]; then
  CLEAN_CMD="${TRELLIS_CMD//$'\n'/ }"
  CLEAN_CMD="${CLEAN_CMD//$'\r'/ }"
  export TRELLIS_CMD="$CLEAN_CMD"
else
  export TRELLIS_CMD="/home/rahul/miniconda3/envs/trellis2/bin/python /home/rahul/FeasibilityAI/tools/trellis-adapter/trellis_cli.py --input {input} --output {output} --mode {mode} --model {model} --prompt \"{prompt}\""
fi

python /home/rahul/FeasibilityAI/tools/trellis-adapter/server.py
