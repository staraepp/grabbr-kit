from jobs.errors import UPDATE, hint_for


def test_bot_check():
    assert "bot check" in hint_for("[youtube] abc: Sign in to confirm you're not a bot. Use --cookies")


def test_age_before_bot():
    assert "Age-restricted" in hint_for("Sign in to confirm your age. This video may be inappropriate for some users.")


def test_update_hint_for_extractor_breakage():
    assert hint_for("[TikTok] 123: Unable to extract webpage video data") == UPDATE
    assert hint_for("HTTP Error 403: Forbidden") == UPDATE


def test_warnings_are_considered():
    assert hint_for("Something failed", "YouTube is forcing SABR streaming for this client") == UPDATE


def test_unknown_error_has_no_hint():
    assert hint_for("KeyError: 'foo'") is None
