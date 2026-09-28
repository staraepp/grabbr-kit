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


def main() -> int:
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
