# 仕様: REV-38, REV-39
"""Reviewer "Shelf 設定" dialog: strings, bridge-only behaviour, escaping, and no new sidecar surface."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from marginalia_reviewer.app import create_app
from marginalia_reviewer.config import Settings
from marginalia_reviewer.ui import INDEX_HTML


def shelf_script() -> str:
    """The inline script lines that implement the Shelf settings dialog."""
    start = INDEX_HTML.index("let shelfBusy=false,shelfOpener=null;")
    end = INDEX_HTML.index("document.querySelector('#shelfDialog').addEventListener('close'")
    end = INDEX_HTML.index("\n", end)
    return INDEX_HTML[start:end]


def test_ui_has_the_shelf_settings_surface() -> None:
    for text in (
        'id="shelfSettingsOpen"', "Shelf 設定", 'id="shelfDialog"', 'aria-labelledby="shelfDialogTitle"',
        "Shelf の名前", "状態", "登録されている場所", "実際に開いている場所", "一致／不一致",
        "一致しています", "一致していません。変更してください", "Shelf を変更…", "閉じる",
        "Desktop から開いたときだけ設定できます",
        "Reviewer で承認済みの引用は、Desktop の「Shelfを更新」で新しい Shelf に反映されます（旧 Shelf の内容は変わりません）。",
        "unavailable:'Shelf の設定を確認できません'", "changed-during-confirm",
        "context==='shelfSettings'",
    ):
        assert text in INDEX_HTML, text
    # Same dialog conventions as the other dialogs: modal, autofocus on the safe button, focus returns.
    assert "<dialog" in INDEX_HTML and re.search(r'id="shelfClose"[^>]*\bautofocus\b', INDEX_HTML)
    assert "document.querySelector('#shelfDialog').addEventListener('cancel'" in INDEX_HTML
    assert "dialog.showModal()" in shelf_script()
    assert "opener.focus()" in shelf_script()


def test_the_change_goes_only_through_the_argument_less_desktop_bridge() -> None:
    script = shelf_script()
    # Only the preload bridge is used, and without any argument: the page never supplies a path.
    assert "bridge.getShelfStatus()" in script and "bridge.requestShelfChange()" in script
    assert re.search(r"getShelfStatus\([^)]", script) is None
    assert re.search(r"requestShelfChange\([^)]", script) is None
    # Plain browser / tests: the bridge is missing, so the note is shown and the change button is disabled.
    assert "typeof bridge.getShelfStatus==='function'" in script
    assert "Desktop から開いたときだけ設定できます" in script and "change.disabled=true" in script


def test_absolute_paths_are_display_only_and_never_persisted_or_sent() -> None:
    script = shelf_script()
    for forbidden in ("localStorage", "sessionStorage", "indexedDB", "api(", "fetch(", "XMLHttpRequest", "sendBeacon", "document.cookie"):
        assert forbidden not in script, forbidden
    assert "registryValue" in script and "activeRoot" in script


def test_every_interpolation_in_the_dialog_rows_is_escaped() -> None:
    script = shelf_script()
    row = re.search(r"function shelfRow\(.*", script).group(0)  # type: ignore[union-attr]
    assert "${esc(label)}" in row and "${esc(value)}" in row and "${esc(className)}" in row
    # Nothing but the escaped row builder writes HTML from status values.
    assert script.count(".innerHTML=") == 3  # two empty resets + the escaped rows


def test_the_sidecar_gets_no_new_shelf_endpoint(tmp_path: Path) -> None:
    app = create_app(Settings(workspace=tmp_path / "workspace", desktop_shutdown_token="desktop-secret"))
    paths = sorted({getattr(route, "path", "") for route in app.routes})
    assert not [path for path in paths if "shelf" in path.lower()], paths


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_inline_script_is_syntactically_valid_with_the_shelf_dialog(tmp_path: Path) -> None:
    scripts = re.findall(r"<script>(.*?)</script>", INDEX_HTML, re.S)
    assert scripts
    source = tmp_path / "index.js"
    source.write_text(scripts[0], encoding="utf-8")
    result = subprocess.run(["node", "--check", str(source)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_row_builder_escapes_hostile_names_and_paths(tmp_path: Path) -> None:
    esc = re.search(r"^function esc\(.*$", INDEX_HTML, re.M).group(0)  # type: ignore[union-attr]
    row = re.search(r"^function shelfRow\(.*$", INDEX_HTML, re.M).group(0)  # type: ignore[union-attr]
    harness = tmp_path / "rows.js"
    harness.write_text(
        esc + "\n" + row + "\n"
        + 'const html=shelfRow("Shelf の名前","<img src=x onerror=alert(1)>","a\\" onclick=\\"x");\n'
        + "console.log(JSON.stringify(html));\n",
        encoding="utf-8",
    )
    result = subprocess.run(["node", str(harness)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    html = json.loads(result.stdout)
    assert "<img" not in html and "&lt;img" in html
    assert 'onclick="x' not in html and "&quot;" in html
