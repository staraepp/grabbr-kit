"""Per-user Windows setup. Invoked by install.cmd; no administrator registration."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import venv

REPO = Path(__file__).resolve().parents[1]
HOME = Path.home() / ".grabbr"
HOST_NAME = "fun.staraep.grabbr"


def run(*args: str | Path, cwd: Path | None = None) -> None:
    subprocess.run([str(a) for a in args], cwd=cwd, check=True)


def main() -> None:
    if sys.platform != "win32":
        raise SystemExit("This installer requires Windows.")
    import winreg

    ap = argparse.ArgumentParser()
    ap.add_argument("--no-models", action="store_true")
    ap.add_argument("--no-build", action="store_true")
    args = ap.parse_args()
    if sys.version_info[:2] != (3, 12):
        raise SystemExit("Python 3.12 is required.")
    if os.environ.get("GRABBR_HOME") and Path(os.environ["GRABBR_HOME"]).resolve() != HOME.resolve():
        raise SystemExit("Unset GRABBR_HOME before installing.")
    for name in ("logs", "tmp", "keys", "host", "bin", "models"):
        (HOME / name).mkdir(parents=True, exist_ok=True)
    python = HOME / "venv" / "Scripts" / "python.exe"
    if not python.exists():
        venv.create(HOME / "venv", with_pip=True)
    run(python, "-m", "pip", "install", "--upgrade", "pip")
    run(python, "-m", "pip", "install", "-r", REPO / "companion" / "requirements.txt")
    host = HOME / "host"
    shutil.copytree(REPO / "companion", host, dirs_exist_ok=True,
                    ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache", ".DS_Store"))
    tools = {}
    for name in ("ffmpeg", "ffprobe", "deno"):
        found = shutil.which(name)
        if not found:
            raise SystemExit(f"Missing {name}; run install.cmd again.")
        tools[name] = str(Path(found).resolve())
    (HOME / "tools.json").write_text(json.dumps(tools), encoding="utf-8")
    # Generate the private key locally. Only the public DER goes into the ignored build key.
    node = shutil.which("node")
    if not node:
        raise SystemExit("Node.js is missing.")
    key_script = r"""
const fs = require('node:fs'), crypto = require('node:crypto');
const [keyPath, publicPath] = process.argv.slice(1);
if (!fs.existsSync(keyPath)) {
  const pair = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
  fs.writeFileSync(keyPath, pair.privateKey.export({type:'pkcs8', format:'pem'}), {mode:0o600});
}
const pub = crypto.createPublicKey(fs.readFileSync(keyPath)).export({type:'spki',format:'der'});
fs.writeFileSync(publicPath, pub.toString('base64'));
process.stdout.write(crypto.createHash('sha256').update(pub).digest('hex').slice(0,32).replace(/[0-9a-f]/g, c => String.fromCharCode(97+parseInt(c,16))));
"""
    ext_id = subprocess.check_output([node, "-e", key_script, str(HOME / "keys" / "extension.pem"),
                                      str(REPO / "extension" / ".grabbr-key")], text=True).strip()
    manifest = HOME / f"{HOST_NAME}.json"
    manifest.write_text(json.dumps({"name": HOST_NAME, "description": "GRABBR companion", "type": "stdio",
                                   "path": str(host / "grabbr-host.cmd"),
                                   "allowed_origins": [f"chrome-extension://{ext_id}/"]}, indent=2), encoding="utf-8")
    # Chrome checks both registry views; write both for 32/64-bit Chrome.
    for view in (winreg.KEY_WOW64_32KEY, winreg.KEY_WOW64_64KEY):
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER,
                               rf"Software\Google\Chrome\NativeMessagingHosts\{HOST_NAME}",
                               0, winreg.KEY_WRITE | view) as key:
            winreg.SetValueEx(key, "", 0, winreg.REG_SZ, str(manifest))
    if not args.no_build:
        npm = shutil.which("npm.cmd")
        if not npm:
            raise SystemExit("npm is missing; reinstall Node.js LTS.")
        # Pin pnpm to the project's declared version; no global npm install needed.
        package = json.loads((REPO / "extension" / "package.json").read_text())
        pnpm = package.get("packageManager", "pnpm@10.11.0").split("+", 1)[0]
        npx = str(Path(npm).with_name("npx.cmd"))
        run(npx, "--yes", pnpm, "install", "--frozen-lockfile", cwd=REPO / "extension")
        run(npx, "--yes", pnpm, "build", cwd=REPO / "extension")
    if not args.no_models:
        run(python, host / "prefetch_models.py")
        run(python, host / "prefetch_models.py", "--upscale-fallback")
    run(python, REPO / "scripts" / "drive_host.py", "hello")
    print(f"\nGRABBR installed. Extension ID: {ext_id}")
    print(f"In chrome://extensions enable Developer mode, then Load unpacked:\n{REPO / 'extension' / '.output' / 'chrome-mv3'}")
    print("After updates, rerun install.cmd and reload GRABBR in Chrome. Keep this folder in place.")


if __name__ == "__main__":
    main()
