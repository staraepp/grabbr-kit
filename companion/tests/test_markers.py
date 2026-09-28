import json
import shutil
import subprocess

import pytest

from markers.build import LABEL_CUT, LABEL_DOWNBEAT, all_markers, bar_positions, beat_markers, cut_markers, shift_to_range
from markers.jsx import render_jsx

BEATS = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5]
DOWNS = [1.0, 3.0]  # a pickup beat, then bars of 4


def test_bar_positions_with_pickup():
    assert bar_positions(BEATS, DOWNS) == [(0, 1), (1, 1), (1, 2), (1, 3), (1, 4), (2, 1), (2, 2), (2, 3), (2, 4)]


def test_density_every_every2_downbeats():
    every = beat_markers(BEATS, DOWNS, "every")
    assert [m.comment for m in every] == ["0.1", "BAR 1", "1.2", "1.3", "1.4", "BAR 2", "2.2", "2.3", "2.4"]
    assert [m.label for m in every if m.kind == "downbeat"] == [LABEL_DOWNBEAT, LABEL_DOWNBEAT]
    every2 = beat_markers(BEATS, DOWNS, "every2")
    assert [m.comment for m in every2] == ["0.1", "BAR 1", "1.3", "BAR 2", "2.3"]
    downs = beat_markers(BEATS, DOWNS, "downbeats")
    assert [(m.time, m.comment) for m in downs] == [(1.0, "BAR 1"), (3.0, "BAR 2")]


def test_without_downbeats_every_fourth_is_guessed():
    ms = beat_markers([0.0, 0.5, 1.0, 1.5, 2.0], [], "downbeats")
    assert [m.comment for m in ms] == ["BEAT 1", "BEAT 5"]


def test_cuts_and_merge_order():
    assert [m.comment for m in cut_markers([3.2, 1.1])] == ["CUT 1", "CUT 2"]
    merged = all_markers([1.0, 2.0], [1.0], [1.0], "every")
    assert [(m.time, m.kind) for m in merged] == [(1.0, "cut"), (1.0, "downbeat"), (2.0, "beat")]
    assert merged[0].label == LABEL_CUT


def test_shift_to_range():
    assert shift_to_range([9.0, 10.0, 12.5, 20.0, 21.0], 10.0, 20.0) == [0.0, 2.5, 10.0]
    assert shift_to_range([1.0, 2.0], 0.0, None) == [1.0, 2.0]


def test_jsx_is_es3_and_escapes_titles():
    title = 'He said "hi" \\ </script> ünïcode\nsecond line'
    src = render_jsx(all_markers(BEATS, DOWNS, [2.2], "every"), title=title, footage="clip.mp4", source="https://youtu.be/x")
    for modern in ("let ", "const ", "=>", ".forEach", "`"):
        assert modern not in src
    assert "app.beginUndoGroup" in src and "app.endUndoGroup" in src
    assert 'alert("GRABBR: select the footage layer first' in src
    assert "layer.startTime + MARKERS[i][0] * stretch" in src
    assert "\\u00fc" in src  # non-ASCII escaped
    assert src.isascii()
    assert "\nsecond line" not in src.split("(function")[0]  # header comment stays one line
    assert '"CUT 1"' in src and '"BAR 1"' in src


MOCK_AE = r"""
var log = [];
function CompItem() {}
function MarkerValue(c) { this.comment = c; this.params = {}; }
MarkerValue.prototype.setParameters = function (p) { this.params = p; };
MarkerValue.prototype.getParameters = function () { return this.params; };
function makeMarkerProp(existing) {
  var keys = existing.slice();
  return {
    get numKeys() { return keys.length; },
    keyValue: function (i) { return keys[i - 1].v; },
    removeKey: function (i) { keys.splice(i - 1, 1); },
    setValueAtTime: function (t, v) { keys.push({ t: t, v: v }); keys.sort(function (a, b) { return a.t - b.t; }); },
    all: function () { return keys; }
  };
}
var userMarker = new MarkerValue("my own note");
var mk = makeMarkerProp([{ t: 0.25, v: userMarker }]);
var layer = { name: "clip.mp4", startTime: 10, inPoint: 10, outPoint: 12.2, stretch: 100, property: function () { return mk; } };
var comp = new CompItem(); comp.selectedLayers = [layer];
var app = { project: { activeItem: comp }, beginUndoGroup: function () {}, endUndoGroup: function () {} };
function alert(m) { log.push("ALERT " + m); }
function writeLn(m) { log.push(m); }
"""


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_jsx_runs_in_mock_ae_and_is_idempotent(tmp_path):
    src = render_jsx(all_markers(BEATS, DOWNS, [2.2], "every"), title="T", footage="clip.mp4", source="u")
    script = MOCK_AE + src + src + r"""
console.log(JSON.stringify({log: log, keys: mk.all().map(function (k) { return [Math.round(k.t * 1000) / 1000, k.v.comment, k.v.label === undefined ? null : k.v.label]; })}));
"""
    (tmp_path / "run.js").write_text(script, "utf-8")
    out = json.loads(subprocess.run(["node", str(tmp_path / "run.js")], capture_output=True, text=True, check=True).stdout)
    keys = out["keys"]
    # the user's own marker survives; ours are comp time (startTime 10 + t) and clipped to outPoint 12.2
    assert keys[0] == [0.25, "my own note", None]
    ours = keys[1:]
    assert [k[0] for k in ours] == [10.5, 11.0, 11.5, 12.0, 12.2]
    assert [k[1] for k in ours] == ["0.1", "BAR 1", "1.2", "1.3", "CUT 1"]
    assert out["log"][1].endswith("(replaced 5)")  # second run replaced, didn't duplicate


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_jsx_alerts_without_selection(tmp_path):
    src = render_jsx(all_markers(BEATS, DOWNS, [], "every"), title="Song", footage="f", source="u")
    script = MOCK_AE + "comp.selectedLayers = [];" + src + "console.log(JSON.stringify(log));"
    (tmp_path / "run.js").write_text(script, "utf-8")
    log = json.loads(subprocess.run(["node", str(tmp_path / "run.js")], capture_output=True, text=True, check=True).stdout)
    assert log == ["ALERT GRABBR: select the footage layer first (Song)."]
