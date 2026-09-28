import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


@pytest.fixture(autouse=True)
def isolated_home(tmp_path, monkeypatch):
    """Every test gets its own GRABBR_HOME so nothing touches ~/.grabbr."""
    monkeypatch.setenv("GRABBR_HOME", str(tmp_path / "grabbr-home"))
    return tmp_path / "grabbr-home"
