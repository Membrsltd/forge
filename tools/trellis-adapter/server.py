from __future__ import annotations

import base64
import io
import os
import json
import urllib.request
import urllib.error
import subprocess
import tempfile
from typing import Optional, Tuple

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

try:
    from PIL import Image, ImageDraw
except Exception:  # pragma: no cover - optional dependency
    Image = None
    ImageDraw = None


app = FastAPI(title="Trellis Adapter", version="0.1.0")


class ConvertRequest(BaseModel):
    imageBase64: str
    imageMime: str = "image/png"
    output: str = "obj"
    mode: str = "auto"
    model: str = "microsoft/TRELLIS.2-4B"
    prompt: Optional[str] = None
    hfToken: Optional[str] = None


class ConvertResponse(BaseModel):
    meshBase64: str
    meshMime: str
    previewBase64: Optional[str] = None
    previewMime: Optional[str] = None


class AuthCheckRequest(BaseModel):
    hfToken: Optional[str] = None


class AuthCheckResponse(BaseModel):
    ok: bool
    message: str
    details: Optional[str] = None


def hf_whoami(token: str) -> dict:
    req = urllib.request.Request(
        "https://huggingface.co/api/whoami-v2",
        headers={"Authorization": f"Bearer {token}"},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def hf_model_access(token: str, model: str) -> Tuple[bool, str]:
    url = f"https://huggingface.co/{model}/resolve/main/config.json"
    req = urllib.request.Request(
        url,
        headers={"Authorization": f"Bearer {token}"},
        method="HEAD",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return True, f"{model}: {resp.status}"
    except urllib.error.HTTPError as exc:
        return False, f"{model}: {exc.code}"
    except Exception as exc:
        return False, f"{model}: error"


def has_trellis_python() -> bool:
    try:
        __import__("trellis2")
        return True
    except Exception:
        return False


def guess_mesh_mime(output: str) -> str:
    lowered = output.lower()
    if lowered.endswith("stl"):
        return "model/stl"
    if lowered.endswith("glb") or lowered.endswith("gltf"):
        return "model/gltf-binary"
    return "model/obj"


def build_mock_obj() -> bytes:
    return (
        "o trellis_mock\n"
        "v -0.5 -0.5 -0.5\n"
        "v 0.5 -0.5 -0.5\n"
        "v 0.5 0.5 -0.5\n"
        "v -0.5 0.5 -0.5\n"
        "v -0.5 -0.5 0.5\n"
        "v 0.5 -0.5 0.5\n"
        "v 0.5 0.5 0.5\n"
        "v -0.5 0.5 0.5\n"
        "f 1 2 3 4\n"
        "f 5 6 7 8\n"
        "f 1 5 8 4\n"
        "f 2 6 7 3\n"
        "f 4 3 7 8\n"
        "f 1 2 6 5\n"
    ).encode("utf-8")


def build_mock_stl() -> bytes:
    return (
        "solid trellis_mock\n"
        "facet normal 0 0 0\n"
        "  outer loop\n"
        "    vertex -0.5 -0.5 -0.5\n"
        "    vertex 0.5 -0.5 -0.5\n"
        "    vertex 0.5 0.5 -0.5\n"
        "  endloop\n"
        "endfacet\n"
        "endsolid trellis_mock\n"
    ).encode("utf-8")


def build_mock_mesh(output: str) -> Tuple[bytes, str]:
    mime = guess_mesh_mime(output)
    if mime == "model/stl":
        return build_mock_stl(), mime
    return build_mock_obj(), mime


def create_preview(image_bytes: bytes) -> Optional[Tuple[bytes, str]]:
    if Image is None or ImageDraw is None:
        return None
    try:
        base = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    except Exception:
        base = Image.new("RGB", (512, 512), (10, 24, 32))
    base = base.resize((512, 512))
    draw = ImageDraw.Draw(base)
    draw.rectangle([(20, 20), (492, 92)], fill=(10, 24, 32))
    draw.text((28, 34), "Trellis adapter preview", fill=(120, 220, 230))
    output = io.BytesIO()
    base.save(output, format="PNG")
    return output.getvalue(), "image/png"


def run_external(
    cmd_template: str,
    image_bytes: bytes,
    output_format: str,
    mode: str,
    model: str,
    prompt: Optional[str],
    hf_token: Optional[str],
) -> Tuple[bytes, str]:
    with tempfile.TemporaryDirectory() as tmp_dir:
        input_path = os.path.join(tmp_dir, "input.png")
        output_path = os.path.join(tmp_dir, f"output.{output_format}")
        with open(input_path, "wb") as handle:
            handle.write(image_bytes)
        replacements = {
            "input": input_path,
            "output": output_path,
            "mode": mode,
            "model": model,
            "prompt": (prompt or "").replace('"', '\\"'),
        }
        command = cmd_template
        for key, value in replacements.items():
            command = command.replace(f"{{{key}}}", value)
        env = os.environ.copy()
        if hf_token:
            env["HF_TOKEN"] = hf_token
            env["HUGGINGFACE_HUB_TOKEN"] = hf_token
        result = subprocess.run(
            command,
            shell=True,
            check=False,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            env=env,
        )
        if result.returncode != 0:
            if result.stdout:
                print(result.stdout)
            raise RuntimeError(f"Trellis command failed: {result.stdout.strip()}")
        if not os.path.exists(output_path):
            if result.stdout:
                print(result.stdout)
            raise RuntimeError("Trellis command did not create an output mesh.")
        with open(output_path, "rb") as handle:
            mesh_bytes = handle.read()
    return mesh_bytes, guess_mesh_mime(output_format)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "trellis_cmd": bool(os.environ.get("TRELLIS_CMD")),
        "trellis_python": has_trellis_python(),
    }


@app.get("/status")
def status():
    return health()


@app.post("/auth-check", response_model=AuthCheckResponse)
def auth_check(payload: AuthCheckRequest) -> AuthCheckResponse:
    token = (payload.hfToken or "").strip()
    if not token:
        raise HTTPException(status_code=400, detail="Hugging Face token missing.")
    try:
        profile = hf_whoami(token)
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Token rejected.") from exc
    name = profile.get("name") or profile.get("user") or "user"
    details = []
    for model in ("facebook/dinov3-vitl16-pretrain-lvd1689m", "briaai/RMBG-2.0"):
        ok, status = hf_model_access(token, model)
        details.append(status + (" (ok)" if ok else " (no access)"))
    return AuthCheckResponse(
        ok=True,
        message=f"Authenticated as {name}.",
        details="; ".join(details) if details else None,
    )


@app.post("/convert", response_model=ConvertResponse)
def convert(payload: ConvertRequest) -> ConvertResponse:
    try:
        image_bytes = base64.b64decode(payload.imageBase64)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid image base64.") from exc

    cmd_template = os.environ.get("TRELLIS_CMD", "").strip()
    try:
        if cmd_template:
            mesh_bytes, mesh_mime = run_external(
                cmd_template,
                image_bytes,
                payload.output,
                payload.mode,
                payload.model,
                payload.prompt,
                payload.hfToken,
            )
        else:
            mesh_bytes, mesh_mime = build_mock_mesh(payload.output)
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    preview = create_preview(image_bytes)
    return ConvertResponse(
        meshBase64=base64.b64encode(mesh_bytes).decode("utf-8"),
        meshMime=mesh_mime,
        previewBase64=base64.b64encode(preview[0]).decode("utf-8") if preview else None,
        previewMime=preview[1] if preview else None,
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=7331)
