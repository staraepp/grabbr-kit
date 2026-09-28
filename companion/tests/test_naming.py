from media.naming import MAX_NAME_BYTES, RESERVED_BYTES, build_basename, sanitize_component


def test_basic_shape():
    assert build_basename("jawed", "Me at the zoo", "jNQXAC9IVRw") == "jawed - Me at the zoo [jNQXAC9IVRw]"


def test_suffix_goes_after_id():
    assert build_basename("a", "b", "c", "(clip)") == "a - b [c] (clip)"


def test_path_separators_and_reserved_chars():
    assert sanitize_component("AC/DC: Live | 2024?") == "AC-DC - Live - 2024"
    assert sanitize_component('say "hi" <now> *') == "say 'hi' now"


def test_no_hidden_or_flag_like_names():
    assert sanitize_component("...secret") == "secret"
    assert sanitize_component("--rm -rf") == "rm -rf"
    assert sanitize_component("trailing dots...") == "trailing dots"


def test_control_and_bidi_characters_removed():
    assert sanitize_component("a\x00b\nc‮d") == "a b c d"


def test_emoji_and_accents_survive():
    assert sanitize_component("Café 🎧 mix") == "Café 🎧 mix"


def test_empty_title_and_missing_uploader():
    assert build_basename(None, "", "abc") == "untitled [abc]"
    assert build_basename("", "   ", None) == "untitled"


def test_id_is_restricted_to_safe_chars():
    assert build_basename("u", "t", "ab/../cd") == "u - t [abcd]"


def test_long_multibyte_title_is_truncated_on_char_boundary():
    name = build_basename("作者", "長い" * 200, "jNQXAC9IVRw")
    assert name.endswith(" [jNQXAC9IVRw]")
    assert len(name.encode("utf-8")) <= MAX_NAME_BYTES - RESERVED_BYTES
    name.encode("utf-8").decode("utf-8")  # still valid UTF-8


def test_uploader_not_repeated_when_title_starts_with_it():
    assert build_basename("Rick Astley", "Rick Astley - Never Gonna Give You Up", "dQw4w9WgXcQ") == "Rick Astley - Never Gonna Give You Up [dQw4w9WgXcQ]"
    assert build_basename("rick astley", "Rick Astley - Song", "x") == "Rick Astley - Song [x]"
