import os

import pytest

import folders


def test_trailing_slash_normalized(tmp_path):
    assert folders.normalize_folder(f"{tmp_path}/") == os.path.normcase(str(tmp_path.resolve()))


def test_only_picked_folders_are_allowed(tmp_path):
    picked = tmp_path / "picked"
    other = tmp_path / "other"
    picked.mkdir()
    other.mkdir()
    folders.remember(f"{picked}/")
    assert folders.require_allowed_dest(str(picked)) == os.path.normcase(str(picked.resolve()))
    with pytest.raises(folders.DestNotAllowed):
        folders.require_allowed_dest(str(other))
    with pytest.raises(folders.DestNotAllowed):
        folders.require_allowed_dest(f"{picked}/../other")
    with pytest.raises(folders.DestNotAllowed):
        folders.require_allowed_dest(None)


def test_deleted_folder_is_rejected(tmp_path):
    gone = tmp_path / "gone"
    gone.mkdir()
    folders.remember(str(gone))
    gone.rmdir()
    with pytest.raises(folders.DestNotAllowed):
        folders.require_allowed_dest(str(gone))


def test_recents_most_recent_first_capped_and_existing(tmp_path):
    dirs = []
    for i in range(8):
        d = tmp_path / f"d{i}"
        d.mkdir()
        dirs.append(d)
        folders.remember(str(d))
    folders.remember(str(dirs[2]))  # bump
    recents = folders.recents()
    assert recents[0] == os.path.normcase(str(dirs[2].resolve()))
    assert len(recents) == folders.RECENTS_SHOWN
    dirs[7].rmdir()
    assert os.path.normcase(str(dirs[7].resolve())) not in folders.recents()
