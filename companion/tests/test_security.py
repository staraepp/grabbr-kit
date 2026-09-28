import pytest

from security import UrlNotAllowed, parse_supported_url, require_supported_url

YT = "https://www.youtube.com/watch?v=jNQXAC9IVRw"


@pytest.mark.parametrize(
    "url",
    [
        "https://www.youtube.com/watch?v=jNQXAC9IVRw",
        "https://youtube.com/watch?v=jNQXAC9IVRw&t=12s&list=PL123",
        "http://m.youtube.com/watch?feature=share&v=jNQXAC9IVRw",
        "https://music.youtube.com/watch?v=jNQXAC9IVRw",
        "https://youtu.be/jNQXAC9IVRw?si=abc",
        "https://www.youtube.com/shorts/jNQXAC9IVRw",
        "https://www.youtube.com/shorts/jNQXAC9IVRw/",
    ],
)
def test_youtube_variants_canonicalize(url):
    parsed = parse_supported_url(url)
    assert parsed is not None
    assert parsed.platform == "youtube"
    assert parsed.canonical == YT


def test_tiktok_video():
    parsed = parse_supported_url("https://www.tiktok.com/@scout2015/video/6718335390845095173?lang=en")
    assert parsed is not None
    assert parsed.platform == "tiktok"
    assert parsed.canonical == "https://www.tiktok.com/@scout2015/video/6718335390845095173"


@pytest.mark.parametrize(
    "url",
    [
        "https://www.youtube.com/playlist?list=PL123",
        "https://www.youtube.com/@channel",
        "https://www.youtube.com/watch?v=short",
        "https://www.youtube.com.evil.com/watch?v=jNQXAC9IVRw",
        "https://evil.com/?u=https://www.youtube.com/watch?v=jNQXAC9IVRw",
        "https://user:pass@www.youtube.com/watch?v=jNQXAC9IVRw",
        "https://www.youtube.com:8443/watch?v=jNQXAC9IVRw",
        "file:///etc/passwd",
        "javascript:alert(1)",
        "https://www.tiktok.com/@scout2015",
        "https://www.tiktok.com/foryou",
        "https://vimeo.com/123",
        "",
        None,
        42,
    ],
)
def test_rejects_everything_else(url):
    assert parse_supported_url(url) is None


def test_require_raises():
    with pytest.raises(UrlNotAllowed):
        require_supported_url("https://vimeo.com/1")
