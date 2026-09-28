import library


def add(**kw):
    base = dict(job_id="j", kind="video", media="video", title="Me at the zoo", uploader="jawed",
                url="https://www.youtube.com/watch?v=jNQXAC9IVRw", video_id="jNQXAC9IVRw", platform="youtube",
                files=["/out/a.mp4"], detail="MP4", settings={"mode": "video"})
    base.update(kw)
    return library.add_item(**base)


def test_add_query_and_paths():
    item = add()
    res = library.query()
    assert res["total"] == 1
    row = res["items"][0]
    assert row["id"] == item and row["paths"] == ["/out/a.mp4"] and row["settings"] == {"mode": "video"}
    assert library.knows_path("/out/a.mp4")
    assert not library.knows_path("/etc/passwd")


def test_search_title_creator_and_bpm():
    add(title="Night drive", uploader="synthwave", bpm=128.0, files=["/o/1.wav"], kind="audio", media="audio")
    add(title="Cat video", uploader="cats", bpm=None, files=["/o/2.mp4"])
    assert [r["title"] for r in library.query("night")["items"]] == ["Night drive"]
    assert [r["title"] for r in library.query("CATS")["items"]] == ["Cat video"]
    assert [r["title"] for r in library.query("127")["items"]] == ["Night drive"]
    assert [r["title"] for r in library.query("128bpm")["items"]] == ["Night drive"]
    assert library.query("100%_")["total"] == 0  # LIKE wildcards are stripped


def test_filters():
    add(kind="clip", files=["/o/c.mp4"])
    add(kind="audio", media="audio", files=["/o/a.wav"])
    add(kind="pack", media="files", files=["/o/p"])
    assert library.query(filt="clips")["total"] == 1
    assert library.query(filt="audio")["total"] == 1
    assert library.query(filt="packs")["total"] == 1
    assert library.query(filt="all")["total"] == 3


def test_backfill_analysis_and_delete():
    item = add()
    library.update_analysis("jNQXAC9IVRw", "youtube", 120.0, "C major")
    row = library.get(item)
    assert (row["bpm"], row["key"]) == (120.0, "C major")
    library.delete(item)
    assert library.get(item) is None
    assert not library.knows_path("/out/a.mp4")
