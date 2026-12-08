from __future__ import annotations

import argparse
import os
import sys
from typing import Any


def add_repo_to_path() -> None:
    repo = os.environ.get("TRELLIS_REPO", "").strip()
    if repo and repo not in sys.path:
        sys.path.insert(0, repo)


def load_pipeline(model: str, device: str) -> Any:
    add_repo_to_path()
    try:
        from trellis2.pipelines import Trellis2ImageTo3DPipeline  # type: ignore
    except ModuleNotFoundError as exc:
        raise RuntimeError(
            "Trellis 2 Python module not found. Install the Trellis 2 repo or set TRELLIS_REPO."
        ) from exc
    except Exception as exc:
        raise RuntimeError(f"Trellis 2 import failed: {exc}") from exc

    pipe = Trellis2ImageTo3DPipeline.from_pretrained(model)
    fallback = getattr(pipe, "_image_cond_fallback", None)
    if fallback:
        print(f"[trellis] image conditioner fallback active: {fallback}", file=sys.stderr)
    rembg_fallback = getattr(pipe, "_rembg_fallback", None)
    if rembg_fallback:
        print(f"[trellis] rembg fallback active: {rembg_fallback}", file=sys.stderr)
    if hasattr(pipe, "to"):
        pipe.to(device)
    return pipe


def pick_device(mode: str) -> str:
    mode = mode.lower()
    if mode == "cpu":
        return "cpu"
    if mode == "gpu":
        return "cuda"
    try:
        import torch  # type: ignore

        return "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:
        return "cpu"


def extract_mesh(result: Any) -> Any:
    if result is None:
        return None
    if isinstance(result, (list, tuple)):
        return result[0] if result else None
    if isinstance(result, dict):
        for key in ("mesh", "meshes", "mesh_data", "mesh_obj", "obj"):
            if key in result:
                value = result[key]
                if isinstance(value, list) and value:
                    return value[0]
                return value
    if hasattr(result, "mesh"):
        return getattr(result, "mesh")
    return result


def save_mesh(mesh: Any, output_path: str) -> None:
    if mesh is None:
        raise RuntimeError("Mesh output missing from Trellis result.")
    if hasattr(mesh, "export"):
        mesh.export(output_path)
        return
    if isinstance(mesh, bytes):
        with open(output_path, "wb") as handle:
            handle.write(mesh)
        return
    if isinstance(mesh, str):
        with open(output_path, "w", encoding="utf-8") as handle:
            handle.write(mesh)
        return
    if isinstance(mesh, dict) and "vertices" in mesh and "faces" in mesh:
        try:
            import trimesh  # type: ignore

            obj = trimesh.Trimesh(vertices=mesh["vertices"], faces=mesh["faces"])
            obj.export(output_path)
            return
        except Exception as exc:
            raise RuntimeError(
                "Mesh dict detected but trimesh not available to export."
            ) from exc
    raise RuntimeError("Unsupported mesh format returned by Trellis.")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--mode", default="auto")
    parser.add_argument("--model", default="microsoft/TRELLIS.2-4B")
    parser.add_argument("--prompt", default="")
    args = parser.parse_args()

    try:
        from PIL import Image  # type: ignore
    except Exception as exc:
        raise RuntimeError("Pillow is required for Trellis CLI.") from exc

    device = pick_device(args.mode)
    pipe = load_pipeline(args.model, device)
    image = Image.open(args.input).convert("RGB")

    result = None
    if hasattr(pipe, "run"):
        try:
            result = pipe.run(image)
        except TypeError:
            result = pipe.run(image, num_samples=1)
    elif callable(pipe):
        try:
            result = pipe(image=image, prompt=args.prompt or None)
        except TypeError:
            result = pipe(image, args.prompt) if args.prompt else pipe(image)
    else:
        raise RuntimeError("Trellis pipeline is not callable.")

    mesh = extract_mesh(result)
    save_mesh(mesh, args.output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
