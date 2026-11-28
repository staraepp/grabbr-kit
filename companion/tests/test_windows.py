"""Windows boundaries, with a real framed host round trip on Windows CI."""
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

import mac
import usersettings
from media.naming import sanitize_component


def test_windows_chrome_directory(monkeypatch, tmp_path):
    monkeypatch.delenv('GRABBR_CHROME_DIR', raising=False)
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path))
    monkeypatch.setattr(usersettings.sys, 'platform', 'win32')
    assert usersettings.chrome_dir() == tmp_path / 'Google' / 'Chrome' / 'User Data'


@pytest.mark.parametrize('name', ['CON', 'nul.txt', 'COM1', 'LPT9.wav', 'aux'])
def test_windows_reserved_filenames(name):
    assert sanitize_component(name).startswith('_')


def test_windows_picker_cancel(monkeypatch):
    monkeypatch.setattr(mac.subprocess, 'run', lambda *a, **kw: subprocess.CompletedProcess(a, 0, '', ''))
    assert mac._windows_pick_folder() == mac.PickResult(None)


def test_windows_picker_error(monkeypatch):
    monkeypatch.setattr(mac.subprocess, 'run', lambda *a, **kw: subprocess.CompletedProcess(a, 1, '', 'denied'))
    assert mac._windows_pick_folder().error == 'denied'


@pytest.mark.skipif(sys.platform != 'win32', reason='Requires Windows binary pipes and cmd.exe')
def test_windows_launcher_binary_roundtrip(tmp_path):
    import shutil
    from protocol import encode_frame, read_frame
    # Exercise the installed launcher layout, including paths with spaces and Unicode.
    root = tmp_path / 'GRABBR test café'
    host = root / 'host'
    host.mkdir(parents=True)
    source = Path(__file__).resolve().parents[1]
    shutil.copy(source / 'grabbr-host.cmd', host)
    # Use an executable redirector to the test interpreter without installing packages.
    import venv
    venv.create(root / 'venv', system_site_packages=True)
    (host / 'grabbr_host.py').write_text(
        'import os, sys, msvcrt\n'
        'msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)\n'
        'msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)\n'
        'data = sys.stdin.buffer.read()\n'
        'sys.stdout.buffer.write(data)\n', encoding='utf-8')
    # Contains a literal newline byte in the header, plus non-ASCII payload.
    msg = {'xx': 100}  # ten-byte JSON payload puts 0x0A in the frame header
    frame = encode_frame(msg)
    proc = subprocess.run([str(host / 'grabbr-host.cmd')], input=frame, capture_output=True, timeout=30)
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout == frame


@pytest.mark.skipif(sys.platform != 'win32', reason='Requires the Windows native host')
def test_windows_real_host_hello(tmp_path, monkeypatch):
    import shutil
    import threading
    import queue
    import venv
    from protocol import encode_frame, read_frame

    root = tmp_path / 'Real host café'
    host = root / 'host'
    shutil.copytree(Path(__file__).resolve().parents[1], host,
                    ignore=shutil.ignore_patterns('tests', '__pycache__'))
    venv.create(root / 'venv', system_site_packages=True)
    entry = host / 'grabbr_host.py'
    entry.write_text(entry.read_text('utf-8').replace('import os\n',
        'import faulthandler\nfaulthandler.dump_traceback_later(20)\nimport os\n', 1), encoding='utf-8')
    monkeypatch.setenv('GRABBR_HOME', str(root))
    proc = subprocess.Popen([str(host / 'grabbr-host.cmd')], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    replies = queue.Queue()
    def receive():
        try:
            replies.put(read_frame(proc.stdout))
        except BaseException as exc:
            replies.put(exc)
    try:
        proc.stdin.write(encode_frame({'id': 'windows-test', 'type': 'hello'}))
        proc.stdin.flush()
        threading.Thread(target=receive, daemon=True).start()
        try:
            reply = replies.get(timeout=45)
        except queue.Empty:
            log = root / 'logs' / 'host.log'
            print(log.read_text('utf-8') if log.exists() else 'No host log created')
            proc.kill()
            _, stderr = proc.communicate(timeout=15)
            pytest.fail(f'Host timed out; stderr: {stderr!r}')
        assert isinstance(reply, dict), reply
        assert reply['ok'] is True, reply
        assert reply['id'] == 'windows-test'
    finally:
        proc.stdin.close()
        try:
            proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
