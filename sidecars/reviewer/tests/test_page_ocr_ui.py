"""ORQ-09: the Page OCR "行ごとに改行する" checkbox (display only, remembered in a cookie)."""
from __future__ import annotations

import json
import random
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from marginalia_reviewer.ui import INDEX_HTML


def _random_text(rng: random.Random, length: int) -> str:
    """Random hiragana: tests never use a real passage."""
    return "".join(chr(rng.randrange(0x3041, 0x3094)) for _ in range(length))


def _function(name: str) -> str:
    return re.search(rf"^function {name}\(.*$", INDEX_HTML, re.M).group(0)  # type: ignore[union-attr]


# ORQ-09
def test_ui_has_a_labelled_checkbox_that_does_not_mark_the_review_as_edited() -> None:
    assert re.search(r'<label class="check-row"><input id="pageOcrLineBreaks" type="checkbox"[^<]*<span>行ごとに改行する</span></label>', INDEX_HTML)
    assert not re.search(r'id="pageOcrLineBreaks"[^>]*\bname=', INDEX_HTML)  # not part of the saved form data
    assert "if(event.target.id!=='pageOcrLineBreaks')reviewDirty=true" in INDEX_HTML
    assert "bindPageOcr(page);" in INDEX_HTML


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_checkbox_switches_the_text_and_the_choice_is_remembered(tmp_path: Path) -> None:
    rng = random.Random(94)
    first, second = _random_text(rng, 8), _random_text(rng, 8)
    page = {"page_ocr_transcription": first + second, "page_ocr_transcription_lines": first + "\n" + second}
    harness = tmp_path / "page-ocr.js"
    harness.write_text(
        "const jar={},events={},area={value:''},box={checked:false,addEventListener:(n,f)=>{events[n]=f}};\n"
        "const document={\n"
        "  get cookie(){return Object.entries(jar).map(([k,v])=>k+'='+v).join('; ')},\n"
        "  set cookie(t){const [k,v]=t.split(';')[0].split('=');jar[k]=v;this.written=t},\n"
        "  querySelector:s=>s==='#pageOcrLineBreaks'?box:area};\n"
        + "\n".join(_function(name) for name in ("pageOcrLineBreaks", "pageOcrText", "bindPageOcr"))
        + f"\nconst page={json.dumps(page)};\n"
        "const out={initial:pageOcrLineBreaks()};bindPageOcr(page);\n"
        "box.checked=true;events.change();out.on=area.value;out.remembered=pageOcrLineBreaks();out.cookie=document.written;\n"
        "box.checked=false;events.change();out.off=area.value;out.forgotten=pageOcrLineBreaks();\n"
        "let prevented=0;for(const key of ['Enter',' '])events.keydown({key,preventDefault:()=>{prevented++}});\n"
        "out.prevented=prevented;console.log(JSON.stringify(out));\n",
        encoding="utf-8",
    )
    result = subprocess.run(["node", str(harness)], capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == 0, result.stderr
    out = json.loads(result.stdout)
    assert out["initial"] is False and out["remembered"] is True and out["forgotten"] is False
    assert out["on"] == page["page_ocr_transcription_lines"] and out["off"] == page["page_ocr_transcription"]
    assert "Max-Age=" in out["cookie"]  # outlives the browser session
    assert out["prevented"] == 1  # Enter does not submit the review; Space still toggles
