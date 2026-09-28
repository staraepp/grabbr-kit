from mac import parse_choose_folder


def test_picked_folder_keeps_raw_path():
    r = parse_choose_folder(0, "/Users/star/Movies/Edit 04/\n", "")
    assert r.path == "/Users/star/Movies/Edit 04/"
    assert r.error is None


def test_cancel_is_not_an_error():
    r = parse_choose_folder(1, "", "execution error: User canceled. (-128)\n")
    assert r.path is None and r.error is None


def test_other_failures_are_errors():
    r = parse_choose_folder(1, "", "execution error: Not authorized (-1743)")
    assert r.path is None and "-1743" in (r.error or "")


def test_garbage_output_is_an_error():
    assert parse_choose_folder(0, "alias Macintosh HD:Users:", "").error
