"""ExtendScript (ES3) that drops GRABBR markers onto the selected layer. Pure string building."""

from __future__ import annotations

import json
from collections.abc import Sequence

from markers.build import Marker

TAG = "grabbr"


def _js(value: object) -> str:
    """A JS literal. json.dumps with ensure_ascii gives ES3-safe strings (\\uXXXX escapes)."""
    return json.dumps(value, ensure_ascii=True)


def _comment_line(text: str) -> str:
    """One line, ASCII only: ExtendScript may read a BOM-less file as Latin-1."""
    return " ".join(text.split())[:200].encode("ascii", "replace").decode("ascii")


def render_jsx(markers: Sequence[Marker], *, title: str, footage: str, source: str) -> str:
    rows = ",\n".join(f"    [{m.time:.3f}, {_js(m.comment)}, {m.label}]" for m in markers)
    return f"""// GRABBR markers: {_comment_line(title)}
// For: {_comment_line(footage)}
// Source: {_comment_line(source)}
//
// In After Effects: select the layer that uses this footage, then
// File > Scripts > Run Script File... and pick this file.
// Running it again replaces the markers it added earlier (nothing else is touched).
// One Cmd+Z removes them all.
(function () {{
  var MARKERS = [
{rows}
  ];
  var TITLE = {_js(title)};

  var comp = app.project.activeItem;
  if (!(comp instanceof CompItem)) {{
    alert("GRABBR: open the composition first, then select the footage layer.");
    return;
  }}
  if (comp.selectedLayers.length === 0) {{
    alert("GRABBR: select the footage layer first (" + TITLE + ").");
    return;
  }}
  var layer = comp.selectedLayers[0];
  var mk = layer.property("ADBE Marker");
  // Marker times are comp time: footage time scaled by the layer's stretch, offset by its start.
  var stretch = layer.stretch / 100;

  function isOurs(value) {{
    try {{
      var p = value.getParameters();
      if (p && p.{TAG} === "1") return true;
    }} catch (e) {{}}
    return false;
  }}

  app.beginUndoGroup("GRABBR markers");
  var added = 0, removed = 0;
  try {{
    for (var k = mk.numKeys; k >= 1; k--) {{
      if (isOurs(mk.keyValue(k))) {{
        mk.removeKey(k);
        removed++;
      }}
    }}
    for (var i = 0; i < MARKERS.length; i++) {{
      var t = layer.startTime + MARKERS[i][0] * stretch;
      if (t < layer.inPoint - 0.0005 || t > layer.outPoint + 0.0005) continue;
      var mv = new MarkerValue(MARKERS[i][1]);
      try {{ mv.label = MARKERS[i][2]; }} catch (e1) {{}}
      mv.setParameters({{ {TAG}: "1" }});
      mk.setValueAtTime(t, mv);
      added++;
    }}
  }} catch (err) {{
    alert("GRABBR: couldn't add markers: " + err.toString());
  }} finally {{
    app.endUndoGroup();
  }}
  writeLn("GRABBR: " + added + " markers on " + layer.name + (removed ? " (replaced " + removed + ")" : ""));
}})();
"""
