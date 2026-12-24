// Real Electron smoke for natural's theme bridge (N2): the four bundled themes are applied one by one through the
// command palette, and for each one
//   (a) --exo-* resolves to the --color-* it is read from, and --color-* matches design 4.2,
//   (b) the sp-theme that wraps natural follows the theme (color = scheme, system spectrum-two, lang ja, scale medium),
//   (c) Spectrum parts temporarily inserted into the page take their colors from the theme (no color that is not derived
//       from the theme's own colors, and the accent button reads the accent, hover and press colors),
//   (d) the parts use the Noto Sans JP stack (and whether Noto Sans JP is really installed is reported),
//   (e) a 1280x800 picture is written to docs/design/n2-screens/<theme>.png.
// The inserted parts exist only inside this run; nothing is added to the product screen. Everything is the real app in a
// temporary profile; no real user data is touched. Results are PASS / FAIL / NOT VERIFIED per item.
//
// Usage: npm run build && node test/exo-natural-theme-smoke.mjs [--json <file>] [--keep] [--no-shots]
//        node test/exo-natural-theme-smoke.mjs --knockout   (which bridge variables change a part's look; no PASS/FAIL)
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { electronExecutable, mainPath, desktopRoot, repositoryRoot, firstAppWindow } from "./electron-smoke-launcher.mjs";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next one */ }
  }
  throw new Error("playwright or playwright-core is required: npm install --no-save playwright-core");
}
const { _electron } = loadPlaywright();

const STORAGE_KEY = "maginalia.exo.active.v1";
const SHOT_DIR = path.join(repositoryRoot, "docs", "design", "n2-screens");
const BRIDGE_CSS = path.join(repositoryRoot, "exo", "natural", "src", "styles", "bridge-spectrum.css");
const KNOCKOUT = process.argv.includes("--knockout");
const WITH_SHOTS = !process.argv.includes("--no-shots") && !KNOCKOUT;

// id, name in the palette, scheme, and the base colors of design 4.2 that identify the theme.
const THEMES = [
  { id: "builtin.paper", query: "紙", scheme: "light", colors: { canvas: "#f4f1eb", surface: "#fffdf8", "ink-primary": "#24313d", accent: "#9b4b36", focus: "#273f59" } },
  { id: "builtin.old-book", query: "古書", scheme: "light", colors: { canvas: "#e9dcc3", surface: "#f6ecd8", "ink-primary": "#3b2f22", accent: "#8a3a1e", focus: "#4f3418" } },
  { id: "builtin.night", query: "夜", scheme: "dark", colors: { canvas: "#15181c", surface: "#1d2126", "ink-primary": "#e7e2d9", accent: "#e4997f", focus: "#9cc4ee" } },
  { id: "builtin.ink", query: "墨", scheme: "light", colors: { canvas: "#ffffff", surface: "#ffffff", "ink-primary": "#000000", accent: "#7a2810", focus: "#0033cc" } }
];

// --exo-* variable -> the core --color-* it is read from (design 4.3).
const EXO_SOURCES = {
  "--exo-frame-bg": "--color-canvas",
  "--exo-dock-bg": "--color-surface-subtle",
  "--exo-panel-bg": "--color-surface",
  "--exo-panel-header-bg": "--color-surface-subtle",
  "--exo-panel-tab-active-bg": "--color-surface",
  "--exo-panel-border": "--color-border-default",
  "--exo-paper-bg": "--color-surface",
  "--exo-drop-target": "--color-focus",
  "--exo-drop-target-soft": "--color-selection",
  "--exo-grip": "--color-border-strong",
  "--exo-chrome-text": "--color-ink-primary",
  "--exo-chrome-text-muted": "--color-ink-secondary",
  "--exo-accent": "--color-accent"
};

const results = [];
function report(name, status, detail = "") {
  results.push({ name, status, detail });
  process.stdout.write(`${status} ${name}${detail ? ` — ${detail}` : ""}\n`);
}
const check = (name, ok, detail = "") => report(name, ok ? "PASS" : "FAIL", detail);

// Spectrum parts inserted for the run. Japanese labels everywhere.
const FIXTURE_HTML = `
<div data-smoke-fixture style="position:absolute;right:16px;top:56px;z-index:10;display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:16px;width:640px;box-sizing:border-box;background:var(--exo-panel-bg);color:var(--exo-chrome-text);border:1px solid var(--exo-panel-border);border-radius:var(--exo-radius-panel)">
  <div style="display:flex;flex-direction:column;gap:12px;min-width:0">
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <sp-button id="f-accent" variant="accent">保存する</sp-button>
      <sp-button id="f-secondary" variant="secondary">戻る</sp-button>
      <sp-button id="f-negative" variant="negative">削除する</sp-button>
    </div>
    <sp-textfield id="f-text" label="題名" placeholder="題名を入力" value="日本語の題名"></sp-textfield>
    <sp-textfield id="f-placeholder" label="副題" placeholder="副題を入力"></sp-textfield>
    <sp-textfield id="f-invalid" label="必須" invalid value="不正な値"></sp-textfield>
    <sp-picker id="f-picker" label="並び順" value="name"><sp-menu-item value="name">名前順</sp-menu-item><sp-menu-item value="date">日付順</sp-menu-item></sp-picker>
    <div style="display:flex;gap:16px;flex-wrap:wrap"><sp-checkbox id="f-check" checked>自動保存</sp-checkbox><sp-checkbox id="f-check2">折り返し</sp-checkbox><sp-switch id="f-switch" checked>下書き</sp-switch></div>
    <sp-radio-group id="f-radio" label="表示" selected="list"><sp-radio value="list">一覧</sp-radio><sp-radio value="grid">並べて表示</sp-radio></sp-radio-group>
    <sp-action-menu id="f-action" label="操作"><sp-menu-item>別のウィンドウで開く</sp-menu-item><sp-menu-divider></sp-menu-divider><sp-menu-item>このパネルを閉じる</sp-menu-item></sp-action-menu>
  </div>
  <div style="display:flex;flex-direction:column;gap:12px;min-width:0">
    <sp-tabs id="f-tabs" selected="shelf"><sp-tab label="本棚" value="shelf"></sp-tab><sp-tab label="注と引用" value="notes"></sp-tab></sp-tabs>
    <sp-menu id="f-menu" style="width:100%"><sp-menu-item selected>ファイル</sp-menu-item><sp-menu-item>見出し</sp-menu-item><sp-menu-divider></sp-menu-divider><sp-menu-item disabled>無効な項目</sp-menu-item></sp-menu>
    <sp-dialog id="f-dialog" size="s" style="width:100%"><h2 slot="heading">確認</h2>この文書を保存しますか。<sp-button slot="button" variant="secondary" treatment="outline">やめる</sp-button><sp-button slot="button" variant="accent">保存する</sp-button></sp-dialog>
    <sp-tooltip id="f-tooltip" open placement="bottom" style="position:relative">保存（Ctrl+S）</sp-tooltip>
  </div>
</div>`;

// ---------------------------------------------------------------------------------------------- page-side helpers
// Installed once per page as window.__n2. Colors are resolved through a canvas so rgb(), color(srgb ...) and
// color-mix() results compare as plain 0-255 numbers.
function installHelpers() {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const toRgba = (css) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "#000000";
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return { r, g, b, a: a / 255 };
  };
  // Resolves `var(--x)` (or any color expression) as seen from `scope`.
  const resolve = (scope, expression) => {
    const probe = scope.ownerDocument.createElement("span");
    probe.style.cssText = `position:absolute;visibility:hidden;color:${expression}`;
    scope.appendChild(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return toRgba(value);
  };
  const same = (a, b, tolerance = 2) => Math.abs(a.r - b.r) <= tolerance && Math.abs(a.g - b.g) <= tolerance && Math.abs(a.b - b.b) <= tolerance;
  const fmt = (c) => `rgb(${c.r},${c.g},${c.b}${c.a < 1 ? `,${c.a.toFixed(2)}` : ""})`;
  const over = (c, base) => ({ r: Math.round(c.r * c.a + base.r * (1 - c.a)), g: Math.round(c.g * c.a + base.g * (1 - c.a)), b: Math.round(c.b * c.a + base.b * (1 - c.a)), a: 1 });
  const distanceToSegment = (p, a, b) => {
    const ab = [b.r - a.r, b.g - a.g, b.b - a.b];
    const ap = [p.r - a.r, p.g - a.g, p.b - a.b];
    const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2));
    return Math.hypot(ap[0] - t * ab[0], ap[1] - t * ab[1], ap[2] - t * ab[2]);
  };
  // Every element of the composed tree under `root` (light DOM children, then shadow roots).
  const walk = (root, visit, path = []) => {
    const label = root.tagName.toLowerCase() + (root.id ? `#${root.id}` : "") + (typeof root.className === "string" && root.className ? `.${root.className.trim().split(/\s+/).join(".")}` : "");
    visit(root, [...path, label]);
    const children = [...(root.shadowRoot ? root.shadowRoot.children : []), ...root.children];
    for (const child of children) if (child.tagName !== "STYLE") walk(child, visit, [...path, label]);
  };
  // The color-bearing computed values of one element: [property, css value] pairs that are really drawn.
  const drawn = (el, options = {}) => {
    const cs = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0 || cs.visibility === "hidden" || cs.display === "none") return [];
    const out = [];
    if (el.childNodes.length > 0 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== "")) out.push(["color", cs.color]);
    if (cs.backgroundColor !== "rgba(0, 0, 0, 0)") out.push(["background", cs.backgroundColor]);
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      if (cs[`border${side}Style`] !== "none" && Number.parseFloat(cs[`border${side}Width`]) > 0) out.push([`border-${side.toLowerCase()}`, cs[`border${side}Color`]]);
    }
    if (cs.outlineStyle !== "none" && Number.parseFloat(cs.outlineWidth) > 0) out.push(["outline", cs.outlineColor]);
    if (options.fonts && el.childNodes.length > 0 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== "")) out.push(["font", `${cs.fontFamily} ${cs.fontSize}`]);
    // Focus rings and similar decorations live in ::before / ::after as a box-shadow or an outline.
    for (const pseudo of ["::before", "::after"]) {
      const ps = getComputedStyle(el, pseudo);
      if (ps.content === "none" || ps.content === "normal") continue;
      if (ps.boxShadow !== "none") out.push([`${pseudo} shadow`, ps.boxShadow]);
      if (ps.outlineStyle !== "none" && Number.parseFloat(ps.outlineWidth) > 0) out.push([`${pseudo} outline`, ps.outlineColor]);
      if (ps.backgroundColor !== "rgba(0, 0, 0, 0)") out.push([`${pseudo} background`, ps.backgroundColor]);
    }
    if (el instanceof SVGElement && !(el instanceof SVGSVGElement)) {
      if (cs.fill !== "none") out.push(["fill", cs.fill]);
      if (cs.stroke !== "none") out.push(["stroke", cs.stroke]);
    }
    return out;
  };
  // Snapshot of everything drawn in `root`: { "path|prop": css value }. Used to compare two runs.
  const snapshot = (root) => {
    const map = {};
    walk(root, (el, trail) => {
      for (const [prop, value] of drawn(el, { fonts: true })) map[`${trail.join(">")}|${prop}`] = value;
    });
    return map;
  };
  window.__n2 = { toRgba, resolve, same, fmt, over, distanceToSegment, walk, drawn, snapshot };
}

// ------------------------------------------------------------------------------------------------------- the run
const root = await mkdtemp(path.join(tmpdir(), "maginalia-exo-natural-theme-smoke-"));
let app;
try {
  const profile = path.join(root, "profile");
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, "first-run-setup.json"), `${JSON.stringify({ schemaVersion: 1, stage: "complete" })}\n`, "utf8");
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  // The first start of a fresh profile sometimes closes its first window; one retry keeps the smoke from being flaky.
  let page;
  for (let attempt = 1; attempt <= 2 && page === undefined; attempt += 1) {
    app = await _electron.launch({ executablePath: electronExecutable, cwd: desktopRoot, env: childEnv, args: [`--user-data-dir=${profile}`, mainPath] });
    try {
      const candidate = await firstAppWindow(app);
      await candidate.waitForSelector("#workbench", { state: "attached", timeout: 60_000 });
      page = candidate;
    } catch (error) {
      await app.close().catch(() => undefined);
      if (attempt === 2) throw error;
    }
  }
  if (process.env.SMOKE_DEBUG) page.on("console", (message) => process.stdout.write(`CONSOLE ${message.type()} ${message.text()}\n`));
  await page.waitForTimeout(1500);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 800));

  await page.evaluate((key) => window.localStorage.setItem(key, "natural"), STORAGE_KEY);
  await page.reload();
  const naturalUp = await page.waitForSelector(".exo-natural", { timeout: 30_000 }).then(() => true, () => false);
  await page.waitForTimeout(1500);
  await page.evaluate(installHelpers);
  check("natural starts from the stored choice", naturalUp);

  const palette = async (query) => {
    const input = page.locator(".command-palette input").first();
    if (await input.isVisible().catch(() => false)) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
    await page.keyboard.press("Control+Shift+P");
    if (!(await input.waitFor({ timeout: 5_000 }).then(() => true, () => false))) {
      await page.keyboard.press("Control+Shift+P");
      await input.waitFor({ timeout: 10_000 });
    }
    await page.waitForTimeout(200);
    await input.fill(query);
    await page.waitForTimeout(500);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
  };
  const applyTheme = async (theme) => {
    await palette(`>テーマ: ${theme.query}`);
    return page.waitForFunction((id) => document.documentElement.dataset.theme === id, theme.id, { timeout: 8_000 }).then(() => true, () => false);
  };
  const insertFixture = async () => {
    await page.evaluate(async (html) => {
      document.querySelector("[data-smoke-fixture]")?.remove();
      document.querySelector("sp-theme.exo-natural-sp-theme").insertAdjacentHTML("beforeend", html);
      const parts = [...document.querySelector("[data-smoke-fixture]").querySelectorAll("*")].filter((el) => el.localName.startsWith("sp-"));
      await Promise.all(parts.map((el) => el.updateComplete ?? Promise.resolve()));
      await new Promise((resolve) => setTimeout(resolve, 400));
    }, FIXTURE_HTML);
  };

  // ------------------------------------------------------------------------------------ knockout mode (analysis)
  if (KNOCKOUT) {
    await runKnockout();
  } else {
    await mkdir(SHOT_DIR, { recursive: true });
    for (const theme of THEMES) await checkTheme(theme);
    await checkScale();
    await checkCoreScaleSetting();
    await checkFixtureCleanup();
  }

  // ---------------------------------------------------------------------------------------------------- per theme
  async function checkTheme(theme) {
    const applied = theme.id === "builtin.paper" ? true : await applyTheme(theme);
    if (theme.id === "builtin.paper" && !(await page.evaluate(() => document.documentElement.dataset.theme === "builtin.paper"))) {
      await applyTheme(theme);
    }
    await page.waitForTimeout(400);
    const state = await page.evaluate(() => ({ id: document.documentElement.dataset.theme ?? "", scheme: document.documentElement.dataset.themeScheme ?? "" }));
    check(`${theme.id}: applied through the palette`, applied && state.id === theme.id && state.scheme === theme.scheme, JSON.stringify(state));

    // (a) tokens
    const tokens = await page.evaluate(({ sources, expected }) => {
      const h = window.__n2;
      const themeEl = document.querySelector(".exo-natural-theme") ?? document.querySelector(".exo-natural");
      const mismatched = [];
      for (const [exo, color] of Object.entries(sources)) {
        const a = h.resolve(themeEl, `var(${exo})`);
        const b = h.resolve(document.documentElement, `var(${color})`);
        if (!h.same(a, b, 0)) mismatched.push(`${exo}=${h.fmt(a)} vs ${color}=${h.fmt(b)}`);
      }
      const wrong = [];
      for (const [name, hex] of Object.entries(expected)) {
        const got = h.resolve(document.documentElement, `var(--color-${name})`);
        const want = h.toRgba(hex);
        if (!h.same(got, want, 0)) wrong.push(`--color-${name}=${h.fmt(got)} want ${hex}`);
      }
      return { mismatched, wrong, themeElClass: themeEl.className };
    }, { sources: EXO_SOURCES, expected: theme.colors });
    check(`${theme.id}: --exo-* resolves to the --color-* it is read from (13 pairs)`, tokens.mismatched.length === 0, tokens.mismatched.join("; ") || `on .${tokens.themeElClass.split(" ")[0]}`);
    check(`${theme.id}: --color-* of the bundled theme match design 4.2`, tokens.wrong.length === 0, tokens.wrong.join("; "));

    // (b) sp-theme
    const sp = await page.evaluate(() => {
      const el = document.querySelector("sp-theme.exo-natural-sp-theme");
      return el === null ? null : { color: el.color, attrColor: el.getAttribute("color"), system: el.system, lang: el.getAttribute("lang"), scale: el.scale, parent: el.parentElement?.className ?? "" };
    });
    check(`${theme.id}: sp-theme color follows the scheme (${theme.scheme}), spectrum-two, lang ja, scale medium`, sp !== null && sp.color === theme.scheme && sp.attrColor === theme.scheme && sp.system === "spectrum-two" && sp.lang === "ja" && sp.scale === "medium", JSON.stringify(sp));

    // (c) parts
    await insertFixture();
    const audit = await page.evaluate(() => {
      const h = window.__n2;
      const fixture = document.querySelector("[data-smoke-fixture]");
      const themeEl = document.querySelector(".exo-natural-sp-theme");
      const at = (name) => h.resolve(themeEl, `var(${name})`);
      const panel = at("--exo-panel-bg");
      // Every color a part may use is one of the bridged theme colors or a mix of two of them.
      const names = ["--exo-panel-bg", "--exo-frame-bg", "--exo-dock-bg", "--exo-panel-border", "--exo-grip", "--exo-chrome-text", "--exo-chrome-text-muted", "--exo-accent", "--color-accent-hover", "--color-danger", "--color-danger-hover", "--color-on-emphasis", "--color-focus", "--color-selection", "--color-surface-input"];
      const base = names.map(at);
      const allowed = (c) => base.some((p) => h.same(c, p, 3)) || base.some((a, i) => base.some((b, j) => j > i && h.distanceToSegment(c, a, b) <= 4));
      const offenders = new Map();
      let counted = 0;
      h.walk(fixture, (el, trail) => {
        for (const [prop, css] of h.drawn(el)) {
          const c = h.over(h.toRgba(css), panel);
          counted += 1;
          if (!allowed(c)) offenders.set(`${trail.slice(1).join(">")}|${prop}`, h.fmt(c));
        }
      });
      const part = (selector) => fixture.querySelector(selector);
      const inner = (el, selector) => el.shadowRoot?.querySelector(selector);
      const bgOf = (el) => (el ? h.toRgba(getComputedStyle(el).backgroundColor) : null);
      const colorOf = (el) => (el ? h.toRgba(getComputedStyle(el).color) : null);
      const accent = part("#f-accent");
      const input = inner(part("#f-text"), "input");
      const pickerButton = inner(part("#f-picker"), "#button");
      return {
        counted,
        offenders: [...offenders.entries()].slice(0, 8).map(([k, v]) => `${k}=${v}`),
        offenderCount: offenders.size,
        expected: { accent: at("--exo-accent"), onEmphasis: at("--color-on-emphasis"), danger: at("--color-danger"), text: at("--exo-chrome-text"), panel },
        accentBg: bgOf(accent), accentFg: colorOf(accent),
        negativeBg: bgOf(part("#f-negative")), negativeFg: colorOf(part("#f-negative")),
        inputFg: colorOf(input), inputBg: bgOf(input), pickerFg: colorOf(pickerButton),
        tabsFg: colorOf(part("#f-tabs sp-tab")),
        tooltipBg: bgOf(inner(part("#f-tooltip"), "#tooltip")), tooltipFg: colorOf(inner(part("#f-tooltip"), "#tooltip")),
        kinds: [...fixture.querySelectorAll("*")].filter((el) => el.localName.startsWith("sp-")).map((el) => el.localName).filter((v, i, a) => a.indexOf(v) === i).sort(),
        undefinedParts: [...fixture.querySelectorAll("*")].filter((el) => el.localName.startsWith("sp-") && customElements.get(el.localName) === undefined).map((el) => el.localName)
      };
    });
    const fmt = (c) => (c ? `rgb(${c.r},${c.g},${c.b})` : "null");
    const near = (a, b, t = 2) => a !== null && b !== null && Math.abs(a.r - b.r) <= t && Math.abs(a.g - b.g) <= t && Math.abs(a.b - b.b) <= t;
    check(`${theme.id}: the inserted parts (${audit.kinds.length} kinds) are all defined custom elements`, audit.undefinedParts.length === 0 && audit.kinds.length >= 14, audit.undefinedParts.join(", ") || audit.kinds.join(" "));
    check(`${theme.id}: accent button background is --exo-accent`, near(audit.accentBg, audit.expected.accent), `${fmt(audit.accentBg)} want ${fmt(audit.expected.accent)}`);
    check(`${theme.id}: accent and negative button text is --color-on-emphasis (readable on the fill)`, near(audit.accentFg, audit.expected.onEmphasis) && near(audit.negativeFg, audit.expected.onEmphasis), `accent ${fmt(audit.accentFg)}, negative ${fmt(audit.negativeFg)} want ${fmt(audit.expected.onEmphasis)}`);
    check(`${theme.id}: negative button background is --color-danger`, near(audit.negativeBg, audit.expected.danger), `${fmt(audit.negativeBg)} want ${fmt(audit.expected.danger)}`);
    check(`${theme.id}: text field text is --exo-chrome-text and its field is the panel color`, near(audit.inputFg, audit.expected.text) && near(audit.inputBg, audit.expected.panel), `text ${fmt(audit.inputFg)} field ${fmt(audit.inputBg)} want ${fmt(audit.expected.text)} / ${fmt(audit.expected.panel)}`);
    check(`${theme.id}: picker text is --exo-chrome-text`, near(audit.pickerFg, audit.expected.text), `${fmt(audit.pickerFg)} want ${fmt(audit.expected.text)}`);
    check(`${theme.id}: every drawn color of the parts (${audit.counted} samples) is a theme color or a mix of two (no leftover white or Spectrum blue)`, audit.offenderCount === 0, audit.offenders.join("; "));

    // hover / press of the accent button
    const accentBox = await page.locator("#f-accent").boundingBox();
    let hoverNote = "";
    let hoverOk = false;
    if (accentBox !== null) {
      // Colors animate for a moment; wait until the value is the wanted one (or give up after 2s) before reading.
      const settle = (want) => page.waitForFunction((w) => { const c = window.__n2.toRgba(getComputedStyle(document.querySelector("#f-accent")).backgroundColor); return Math.abs(c.r - w.r) <= 2 && Math.abs(c.g - w.g) <= 2 && Math.abs(c.b - w.b) <= 2; }, want, { timeout: 2_000 }).catch(() => undefined);
      const wantHover = await page.evaluate(() => window.__n2.resolve(document.querySelector(".exo-natural-sp-theme"), "var(--color-accent-hover)"));
      await page.mouse.move(accentBox.x + accentBox.width / 2, accentBox.y + accentBox.height / 2);
      await settle(wantHover);
      const hover = { bg: await page.evaluate(() => window.__n2.toRgba(getComputedStyle(document.querySelector("#f-accent")).backgroundColor)), want: wantHover };
      await page.mouse.down();
      await settle(wantHover);
      const down = await page.evaluate(() => window.__n2.toRgba(getComputedStyle(document.querySelector("#f-accent")).backgroundColor));
      await page.mouse.up();
      await page.mouse.move(2, 2);
      hoverOk = near(hover.bg, hover.want) && near(down, hover.want);
      hoverNote = `hover ${fmt(hover.bg)}, press ${fmt(down)}, want ${fmt(hover.want)}`;
    }
    check(`${theme.id}: accent button hover and press use --color-accent-hover`, hoverOk, hoverNote);

    // (d) fonts
    const fonts = await page.evaluate(() => {
      const fixture = document.querySelector("[data-smoke-fixture]");
      const pick = (el, selector) => (selector ? el.shadowRoot?.querySelector(selector) : el);
      const families = {
        button: pick(fixture.querySelector("#f-accent"), "#button") ?? fixture.querySelector("#f-accent"),
        textfield: pick(fixture.querySelector("#f-text"), "input"),
        picker: pick(fixture.querySelector("#f-picker"), "#button"),
        menuItem: fixture.querySelector("#f-menu sp-menu-item"),
        tab: fixture.querySelector("#f-tabs sp-tab"),
        dialogHeading: fixture.querySelector("#f-dialog h2")
      };
      const out = {};
      for (const [name, el] of Object.entries(families)) out[name] = el ? getComputedStyle(el).fontFamily : null;
      const stack = getComputedStyle(document.querySelector(".exo-natural-sp-theme")).getPropertyValue("--spectrum-sans-font-family-stack").trim();
      const cjk = getComputedStyle(document.querySelector(".exo-natural-sp-theme")).getPropertyValue("--spectrum-cjk-font-family-stack").trim();
      const exo = getComputedStyle(document.querySelector(".exo-natural-theme")).getPropertyValue("--exo-font-ui").trim();
      // Is Noto Sans JP really installed? Compare a Japanese string's width against the plain fallbacks.
      const canvas = document.createElement("canvas").getContext("2d");
      const width = (font) => { canvas.font = `32px ${font}`; return canvas.measureText("日本語の見本あいうえお").width; };
      const installed = width('"Noto Sans JP", serif') !== width("serif") || width('"Noto Sans JP", monospace') !== width("monospace");
      return { families: out, stack, cjk, exo, installed };
    });
    const allNoto = Object.values(fonts.families).every((family) => family !== null && family.startsWith('"Noto Sans JP"'));
    check(`${theme.id}: --spectrum-sans/cjk-font-family-stack are --exo-font-ui and every part resolves to the Noto Sans JP stack`, fonts.stack === fonts.exo && fonts.cjk === fonts.exo && fonts.exo.startsWith('"Noto Sans JP"') && allNoto, JSON.stringify({ stack: fonts.stack, cjk: fonts.cjk, families: fonts.families }));
    if (theme.id === "builtin.paper") report("Noto Sans JP is installed on this machine (system font)", fonts.installed ? "PASS" : "NOT VERIFIED", fonts.installed ? "found as a system font; it is NOT bundled with the app (bundling is outside N2)" : "not found: parts fall back to system-ui (allowed in N2); it is NOT bundled with the app");

    // (e) picture
    if (WITH_SHOTS) {
      const file = path.join(SHOT_DIR, `${theme.id.replace(/^builtin\./u, "")}.png`);
      try {
        await page.mouse.move(2, 2);
        await page.waitForTimeout(300);
        await page.screenshot({ path: file, scale: "css" });
        const size = (await readFile(file)).length;
        const dims = await page.evaluate(() => [innerWidth, innerHeight]);
        check(`${theme.id}: picture saved to docs/design/n2-screens/${path.basename(file)}`, size > 5_000 && dims[0] === 1280 && dims[1] === 800, `${size} bytes, viewport ${dims.join("x")}`);
      } catch (error) {
        report(`${theme.id}: picture saved`, "NOT VERIFIED", error instanceof Error ? error.message.split("\n")[0] : String(error));
      }
    }
    await page.evaluate(() => document.querySelector("[data-smoke-fixture]")?.remove());
  }

  // -------------------------------------------------------------------------------------------- scale (data attribute)
  async function checkScale() {
    const read = () => page.evaluate(() => {
      const sp = document.querySelector("sp-theme.exo-natural-sp-theme");
      const theme = document.querySelector(".exo-natural-theme");
      const px = (name) => getComputedStyle(theme).getPropertyValue(name).trim();
      return { attr: document.documentElement.getAttribute("data-exo-scale"), scale: sp.scale, target: px("--exo-target-min"), topbar: px("--exo-topbar-height"), panelHeader: px("--exo-panel-header-height"), inputBar: Math.round(document.querySelector(".exo-natural-inputbar").getBoundingClientRect().height), dock: Math.round(document.querySelector(".exo-natural-dock").getBoundingClientRect().top) };
    });
    const medium = await read();
    check("scale: with data-exo-scale=medium (written by core at startup), sp-theme is medium and --exo-target-min is 32px", medium.attr === "medium" && medium.scale === "medium" && medium.target === "32px", JSON.stringify(medium));
    await page.evaluate(() => document.documentElement.setAttribute("data-exo-scale", "large"));
    await page.waitForTimeout(500);
    const large = await read();
    check("scale: data-exo-scale=large makes sp-theme large, --exo-target-min 40px and the heights grow", large.scale === "large" && large.target === "40px" && Number.parseInt(large.topbar) > Number.parseInt(medium.topbar) && Number.parseInt(large.panelHeader) > Number.parseInt(medium.panelHeader) && large.inputBar >= 40 && large.dock === Number.parseInt(large.topbar) + 46, JSON.stringify(large));
    // A part's real height follows the scale.
    await insertFixture();
    const buttonHeight = await page.evaluate(() => Math.round(document.querySelector("#f-accent").getBoundingClientRect().height));
    await page.evaluate(() => document.documentElement.setAttribute("data-exo-scale", "nonsense"));
    await page.waitForTimeout(500);
    const fallback = await read();
    await page.evaluate(() => { document.documentElement.removeAttribute("data-exo-scale"); document.querySelector("[data-smoke-fixture]")?.remove(); });
    await page.waitForTimeout(500);
    const back = await read();
    check("scale: a Spectrum button is at least 40px tall in large; an unknown value falls back to medium; removing the attribute restores medium", buttonHeight >= 40 && fallback.scale === "medium" && back.scale === "medium" && back.target === "32px", `button ${buttonHeight}px, nonsense -> ${fallback.scale}, removed -> ${back.scale}/${back.target}`);
  }

  // Core side of the scale: the command natural.scale.toggle flips the setting, writes data-exo-scale, stores it, and
  // the choice survives a reload (the same localStorage the restart reads). The stored value is put back afterwards.
  async function checkCoreScaleSetting() {
    // The smoke chose natural by a bare localStorage write, which the settings file would reset on load; write it again before each reload.
    const reloadIntoNatural = async () => {
      await page.evaluate((key) => window.localStorage.setItem(key, "natural"), STORAGE_KEY);
      await page.reload();
      await page.waitForSelector(".exo-natural", { timeout: 30_000 });
      await page.waitForTimeout(1500);
    };
    const state = () => page.evaluate(() => ({ attr: document.documentElement.getAttribute("data-exo-scale"), stored: window.localStorage.getItem("maginalia.exo.scale.v1"), scale: document.querySelector("sp-theme.exo-natural-sp-theme")?.scale ?? null }));
    await page.evaluate(() => { window.localStorage.removeItem("maginalia.exo.scale.v1"); });
    await reloadIntoNatural();
    const start = await state();
    check("core scale: default start is data-exo-scale=medium and sp-theme medium", start.attr === "medium" && start.scale === "medium", JSON.stringify(start));
    await runPaletteCommand("文字とボタンの大きさを切り替える");
    await page.waitForTimeout(800);
    const large = await state();
    check("core scale: command natural.scale.toggle makes data-exo-scale=large, stores it, and sp-theme becomes large", large.attr === "large" && large.stored === "large" && large.scale === "large", JSON.stringify(large));
    await reloadIntoNatural();
    const after = await state();
    check("core scale: large is still applied after a reload", after.attr === "large" && after.scale === "large", JSON.stringify(after));
    await runPaletteCommand("文字とボタンの大きさを切り替える");
    await page.waitForTimeout(800);
    const back = await state();
    check("core scale: the command toggles back to medium", back.attr === "medium" && back.stored === "medium" && back.scale === "medium", JSON.stringify(back));
  }

  async function runPaletteCommand(query) {
    const input = page.locator(".command-palette input").first();
    if (await input.isVisible().catch(() => false)) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
    await page.keyboard.press("Control+Shift+P");
    if (!(await input.waitFor({ timeout: 5_000 }).then(() => true, () => false))) {
      await page.keyboard.press("Control+Shift+P");
      await input.waitFor({ timeout: 10_000 });
    }
    await page.waitForTimeout(200);
    await input.fill(`>${query}`);
    await page.waitForTimeout(500);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
  }

  async function checkFixtureCleanup() {
    const left = await page.evaluate(() => document.querySelectorAll("[data-smoke-fixture]").length);
    check("the inserted parts were removed from the page (nothing is added to the product screen)", left === 0, `${left} left`);
    const shell = await page.evaluate(() => ({ topbar: document.querySelectorAll(".exo-natural .exo-natural-topbar").length, bar: document.querySelectorAll(".exo-natural-inputbar").length, host: document.querySelectorAll(".exo-natural [data-exo-editor-host] .cm-editor").length }));
    check("natural's own selectors (.exo-natural, [data-exo-editor-host], .exo-natural-inputbar) are intact inside the sp-theme", shell.topbar === 1 && shell.bar === 1 && shell.host > 0, JSON.stringify(shell));
  }

  // ----------------------------------------------------------------------------------------------- knockout analysis
  async function runKnockout() {
    const source = await readFile(BRIDGE_CSS, "utf8");
    const body = source.replace(/\/\*[\s\S]*?\*\//gu, "");
    // Rules: selector { --a: x; --b: y; } (the file has only flat rules).
    const rules = [...body.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map((m) => ({
      selector: m[1].trim(),
      names: [...m[2].matchAll(/(--[a-z0-9-]+)\s*:/gu)].map((d) => d[1])
    }));
    // Spectrum's own declaration (text, with var() references) of a variable, so "removing ours" means exactly that.
    const spectrumFiles = (scheme) => [`spectrum-two/theme-${scheme}.css.js`, "spectrum-two/theme.css.js", "spectrum-two/scale-medium.css.js", "spectrum-two/theme-core-tokens.css.js"];
    const declared = new Map();
    const spectrumDeclaration = async (name, scheme) => {
      const key = `${scheme}|${name}`;
      if (declared.has(key)) return declared.get(key);
      let value = null;
      for (const file of spectrumFiles(scheme)) {
        const text = await readFile(path.join(repositoryRoot, "node_modules", "@spectrum-web-components", "theme", "src", file), "utf8").catch(() => "");
        const match = text.match(new RegExp(`${name}:([^;}]*)[;}]`));
        if (match) { value = match[1].trim(); break; }
      }
      declared.set(key, value);
      return value;
    };
    const stateTargets = [
      { name: "accent button hover", selector: "#f-accent", action: "hover" },
      { name: "accent button press", selector: "#f-accent", action: "down" },
      { name: "secondary button hover", selector: "#f-secondary", action: "hover" },
      { name: "negative button hover", selector: "#f-negative", action: "hover" },
      { name: "menu item hover", selector: "#f-menu sp-menu-item:nth-of-type(2)", action: "hover" },
      { name: "tab hover", selector: "#f-tabs sp-tab:nth-of-type(2)", action: "hover" },
      { name: "text field focus", selector: "#f-text", action: "focus" },
      { name: "accent button keyboard focus", selector: "#f-accent", action: "keyfocus" },
      { name: "negative button keyboard focus", selector: "#f-negative", action: "keyfocus" },
      { name: "negative button press", selector: "#f-negative", action: "down" },
      { name: "picker hover", selector: "#f-picker", action: "hover" }
    ];
    // Colors animate for a moment: read again until two reads 120ms apart agree (at most 2s).
    const stable = async (selector) => {
      let last = null;
      let agree = 0;
      for (let i = 0; i < 20 && agree < 2; i += 1) {
        await page.waitForTimeout(130);
        const now = JSON.stringify(await page.evaluate((s) => window.__n2.snapshot(document.querySelector(s)), selector));
        agree = now === last ? agree + 1 : 0;
        last = now;
      }
      return JSON.parse(last);
    };
    const measure = async () => {
      const result = { static: await stable("[data-smoke-fixture]") };
      for (const state of stateTargets) {
        const box = await page.locator(state.selector).first().boundingBox();
        if (box === null) continue;
        const center = [box.x + box.width / 2, box.y + box.height / 2];
        if (state.action === "focus") await page.locator(state.selector).first().focus();
        else if (state.action === "keyfocus") { await page.keyboard.press("Shift"); await page.locator(state.selector).first().focus(); }
        else await page.mouse.move(center[0], center[1]);
        if (state.action === "down") await page.mouse.down();
        // The state must really be applied before reading (a missed hover would look like a difference).
        const pseudo = state.action === "focus" || state.action === "keyfocus" ? ":focus-within" : state.action === "down" ? ":active" : ":hover";
        await page.waitForFunction(({ selector, pseudo }) => document.querySelector(selector)?.matches(pseudo) === true, { selector: state.selector, pseudo }, { timeout: 3_000 }).catch(() => undefined);
        result[state.name] = await stable(state.selector);
        if (state.action === "down") await page.mouse.up();
        if (state.action === "focus" || state.action === "keyfocus") await page.evaluate(() => { document.activeElement?.shadowRoot?.activeElement?.blur?.(); document.activeElement?.blur?.(); });
        await page.mouse.move(2, 2);
      }
      return result;
    };
    const differences = (a, b) => {
      const out = [];
      for (const key of Object.keys(a)) {
        for (const prop of new Set([...Object.keys(a[key] ?? {}), ...Object.keys(b[key] ?? {})])) {
          if ((a[key] ?? {})[prop] !== (b[key] ?? {})[prop]) out.push(`${key === "static" ? "" : `[${key}] `}${prop.split("|")[0].split(">").slice(-2).join(">")}.${prop.split("|")[1]}: ${(b[key] ?? {})[prop] ?? "-"} -> ${(a[key] ?? {})[prop] ?? "-"}`);
        }
      }
      return out;
    };
    const setIndex = process.argv.indexOf("--knockout-set");
    if (setIndex > 0) {
      // Remove several variables at once and report what changes (are they jointly redundant?), in all four themes.
      const names = process.argv[setIndex + 1].split(",").filter(Boolean);
      for (const theme of THEMES) {
        if (!(await applyTheme(theme))) { report(`knockout-set: ${theme.id} applied`, "FAIL"); continue; }
        await page.waitForTimeout(400);
        await insertFixture();
        const baseline = await measure();
        const declarations = [];
        for (const name of names) declarations.push(`${name}: ${(await spectrumDeclaration(name, theme.scheme)) ?? "initial"} !important;`);
        await page.evaluate((css) => {
          document.querySelector("#n2-knock")?.remove();
          const style = document.createElement("style");
          style.id = "n2-knock";
          style.textContent = css;
          document.head.appendChild(style);
        }, `.exo-natural-sp-theme { ${declarations.join(" ")} }`);
        await page.waitForTimeout(100);
        let diff = differences(baseline, await measure());
        if (diff.length > 0 && diff.length <= 3) {
          const again = differences(baseline, await measure());
          if (again.length === 0 || again[0] !== diff[0]) diff = [];
        }
        process.stdout.write(`${diff.length > 0 ? "CHANGES" : "same   "} ${theme.id} removing ${names.length} variables${diff.length > 0 ? `: ${diff.length} differences` : ""}\n`);
        for (const line of diff.slice(0, 12)) process.stdout.write(`    ${line}\n`);
        await page.evaluate(() => { document.querySelector("#n2-knock")?.remove(); document.querySelector("[data-smoke-fixture]")?.remove(); });
      }
      return;
    }
    const onlyIndex = process.argv.indexOf("--only");
    const onlyNames = onlyIndex > 0 ? process.argv[onlyIndex + 1].split(",").filter(Boolean) : null;
    const table = [];
    for (const theme of [THEMES[0], THEMES[2]]) {
      if (!(await applyTheme(theme))) { report(`knockout: ${theme.id} applied`, "FAIL"); continue; }
      await page.waitForTimeout(400);
      await insertFixture();
      const baseline = await measure();
      for (const rule of rules) {
        for (const name of rule.names) {
          if (onlyNames !== null && !onlyNames.includes(name)) continue;
          // "Remove" the variable: declare it again as Spectrum itself declares it (text with var() references, so the
          // other bridged variables still flow through); `initial` when Spectrum declares nothing (the part uses its default).
          const original = await spectrumDeclaration(name, theme.scheme);
          await page.evaluate(({ selector, name, value }) => {
            document.querySelector("#n2-knock")?.remove();
            const style = document.createElement("style");
            style.id = "n2-knock";
            style.textContent = `${selector} { ${name}: ${value ?? "initial"} !important; }`;
            document.head.appendChild(style);
          }, { selector: rule.selector, name, value: original });
          await page.waitForTimeout(80);
          let knocked = await measure();
          let diff = differences(baseline, knocked);
          // A few differences on a hover / press state can be an animation caught half way: count it only if it repeats.
          if (diff.length > 0 && diff.length <= 3) {
            const again = differences(baseline, await measure());
            if (again.length === 0 || again[0] !== diff[0]) diff = [];
          }
          table.push({ theme: theme.id, name, selector: rule.selector, effective: diff.length > 0, count: diff.length, sample: diff.slice(0, 3) });
          process.stdout.write(`${diff.length > 0 ? "EFFECTIVE" : "no-effect"} ${theme.id} ${rule.selector} ${name}${diff.length > 0 ? ` (${diff.length}) e.g. ${diff[0]}` : ""}\n`);
        }
      }
      await page.evaluate(() => { document.querySelector("#n2-knock")?.remove(); document.querySelector("[data-smoke-fixture]")?.remove(); });
    }
    const byName = new Map();
    for (const row of table) {
      const key = `${row.selector} | ${row.name}`;
      const entry = byName.get(key) ?? { effectiveIn: [] };
      if (row.effective) entry.effectiveIn.push(row.theme.replace("builtin.", ""));
      byName.set(key, entry);
    }
    process.stdout.write("\nKNOCKOUT SUMMARY (selector | variable : themes where removing it changes a part)\n");
    for (const [key, entry] of byName) process.stdout.write(`${entry.effectiveIn.length > 0 ? "EFFECTIVE " : "no-effect "}${key} : ${entry.effectiveIn.join(",") || "-"}\n`);
    const jsonIndexK = process.argv.indexOf("--json");
    if (jsonIndexK > 0) await writeFile(process.argv[jsonIndexK + 1], JSON.stringify(table, null, 2), "utf8");
  }
} catch (error) {
  check("smoke ran to completion", false, error instanceof Error ? error.stack?.split("\n").slice(0, 4).join(" | ") : String(error));
} finally {
  await app?.close().catch(() => undefined);
  if (!process.argv.includes("--keep") && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith("maginalia-exo-natural-theme-smoke-")) {
    await rm(root, { recursive: true, force: true });
  }
}
if (!KNOCKOUT) {
  const failed = results.filter((result) => result.status === "FAIL");
  process.stdout.write(`${failed.length === 0 ? "MAGINALIA_EXO_NATURAL_THEME_SMOKE_OK" : "MAGINALIA_EXO_NATURAL_THEME_SMOKE_FAILED"} pass=${results.filter((r) => r.status === "PASS").length} fail=${failed.length} not-verified=${results.filter((r) => r.status === "NOT VERIFIED").length}\n`);
  const jsonIndex = process.argv.indexOf("--json");
  if (jsonIndex > 0) await writeFile(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2), "utf8");
  process.exitCode = failed.length === 0 ? 0 : 1;
}
