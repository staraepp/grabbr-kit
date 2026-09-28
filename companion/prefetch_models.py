"""Download the model weights GRABBR needs, once (install.sh runs this).

At runtime the model hubs are switched offline (mlenv.env), so this is the only place
the Tools models touch the network.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import mlenv  # noqa: E402

# Official Real-ESRGAN weights (BSD-3-Clause) for the PyTorch/MPS upscale fallback.
FALLBACK_WEIGHTS = {
    "realesr-animevideov3.pth": (
        "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-animevideov3.pth",
        "b8a8376811077954d82ca3fcf476f1ac3da3e8a68a4f4d71363008000a18b75d",
    ),
    "RealESRGAN_x4plus.pth": (
        "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth",
        "4fa0d38905f75ac06eb49a7951b426670021be3018265fd191d2125df9d682f1",
    ),
}


def fetch_fallback_weights() -> bool:
    import hashlib
    import urllib.request

    import paths

    folder = paths.models_dir() / "realesrgan"
    folder.mkdir(parents=True, exist_ok=True)
    ok = True
    for name, (url, sha) in FALLBACK_WEIGHTS.items():
        target = folder / name
        if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() == sha:
            print(f"upscale fallback: {name} already installed")
            continue
        part = target.with_suffix(".part")
        urllib.request.urlretrieve(url, part)  # noqa: S310 - fixed https URL, checked below
        if hashlib.sha256(part.read_bytes()).hexdigest() != sha:
            part.unlink(missing_ok=True)
            print(f"upscale fallback: {name} checksum mismatch", file=sys.stderr)
            ok = False
            continue
        part.replace(target)
        print(f"upscale fallback: downloaded {name}")
    return ok


def main() -> int:
    if "--upscale-fallback" in sys.argv:
        return 0 if fetch_fallback_weights() else 1
    os.environ.update(mlenv.env(offline=False))
    ok = True
    if mlenv.demucs_model_ready():
        print(f"stems: {mlenv.DEMUCS_MODEL} already installed")
    else:
        try:
            from demucs.pretrained import get_model

            get_model(mlenv.DEMUCS_MODEL)
            print(f"stems: downloaded {mlenv.DEMUCS_MODEL}")
        except Exception as exc:  # noqa: BLE001
            ok = False
            print(f"stems: download failed: {exc}", file=sys.stderr)
    if mlenv.beat_this_ready():
        print(f"downbeats: beat_this {mlenv.BEAT_THIS_CHECKPOINT} already installed")
    else:
        try:
            from beat_this.inference import load_checkpoint

            load_checkpoint(mlenv.BEAT_THIS_CHECKPOINT)
            print(f"downbeats: downloaded beat_this {mlenv.BEAT_THIS_CHECKPOINT}")
        except Exception as exc:  # noqa: BLE001
            ok = False
            print(f"downbeats: download failed: {exc}", file=sys.stderr)
    print("ready:", mlenv.capabilities())
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
