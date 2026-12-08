# Trellis Adapter

Local HTTP adapter that turns a concept image into a 3D mesh so FeasibilityAI
can call Trellis 2 without embedding the model inside Electron.

## Quick start

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python server.py
```

The adapter listens on `http://127.0.0.1:7331` by default. Point the desktop
app Trellis base URL to that address.

## Endpoints

- `GET /health` or `GET /status` for a quick check.
- `POST /convert` with JSON payload:

```json
{
  "imageBase64": "<base64>",
  "imageMime": "image/png",
  "output": "obj",
  "mode": "auto",
  "model": "microsoft/TRELLIS.2-4B",
  "prompt": "optional context"
}
```

The response includes `meshBase64` and an optional `previewBase64`.

## Running a real Trellis pipeline

Set `TRELLIS_CMD` to a command template that produces a mesh file. The adapter
replaces `{input}`, `{output}`, `{mode}`, `{model}`, and `{prompt}`.

Example:

```bash
export TRELLIS_CMD="python trellis_cli.py --input {input} --output {output} --mode {mode} --model {model}"
python server.py
```

If `TRELLIS_CMD` is not provided, the adapter returns a small mock mesh to keep
the FeasibilityAI flow functional.

### Using the bundled `trellis_cli.py`

1) Install Trellis 2 into the same environment (or set `TRELLIS_REPO` to the repo).
2) Ensure the model weights are available (the `--model` argument can be a local path).

Example:

```bash
export TRELLIS_REPO=/home/rahul/TRELLIS.2
export TRELLIS_CMD="python /home/rahul/FeasibilityAI/tools/trellis-adapter/trellis_cli.py --input {input} --output {output} --mode {mode} --model {model} --prompt \"{prompt}\""
python /home/rahul/FeasibilityAI/tools/trellis-adapter/server.py
```

### WSL + GPU note

Trellis 2 needs a CUDA-capable GPU to run. On WSL, make sure the driver
libraries are visible before launching the adapter:

```bash
export LD_LIBRARY_PATH=/usr/lib/wsl/lib:$LD_LIBRARY_PATH
export TRELLIS_REPO=/home/rahul/TRELLIS.2
export TRELLIS_CMD="/home/rahul/miniconda3/envs/trellis2/bin/python /home/rahul/FeasibilityAI/tools/trellis-adapter/trellis_cli.py --input {input} --output {output} --mode {mode} --model {model} --prompt \"{prompt}\""
python /home/rahul/FeasibilityAI/tools/trellis-adapter/server.py
```

If the app still renders a simple box, the adapter is falling back to mock mode
because Trellis could not run.

## Trellis 2 references

- Repository: https://github.com/microsoft/TRELLIS.2
- Model weights: https://huggingface.co/microsoft/TRELLIS.2-4B
- Optional ComfyUI wrapper: https://github.com/visualbruno/ComfyUI-Trellis2
