/**
 * 書き出しプレビューの組み立て（0.2.x）。書き出し（PDF）と同じ経路で HTML を作る。違いは 2 つだけ:
 * 止まらずにその場所へ印を出すこと（lenient）と、ファイルに何も書かないこと。
 *
 * 同期ブロックの合成 → 退避段落の除去 → 引用の解決 → MOD の整形 → 引用・参考文献の描画 →
 * 画像の取り込み → renderExportDocumentHtml。Markdown→HTML の変換はここでは書かない。
 */
import type { ReviewerResolutionResult } from "../../../reviewer-resolution";
import { createExportDocumentModel } from "../../../renderer/export-document-model";
import {
  planExportQuoteHookItems,
  renderResolvedMarkdown,
  type ExportQuoteOverride
} from "../../../renderer/export-renderer";
import type { ExportModHooks } from "../../../renderer/export-controller";
import type { ComposedMarkdownProjection } from "../../../renderer/synced-block";
import { collectExportImageReferences, type ExportImageAsset, type ExportImageAssets } from "../../../export-project-images";
import type { ExportPresentationSettings } from "../../../export-presentation-settings";
import { stripRetreatForExport } from "../../special-syntax/shared/special-syntax";
import { PAGE_DIMENSIONS, renderExportDocumentHtml } from "../../export-pdf/shared/export-html";

export interface PreviewBuildInput {
  readonly documentId: string;
  readonly revision: number;
  readonly currentText: string;
  readonly settings: ExportPresentationSettings;
}

export interface PreviewBuildDeps {
  /** 同期ブロックの合成。省略時は本文のまま。 */
  readonly compose?: (documentText: string, documentId: string) => Promise<ComposedMarkdownProjection>;
  /** 引用の解決（書誌の修正まで済んだもの）。 */
  readonly resolveReferences: (request: { readonly text: string }) => Promise<ReviewerResolutionResult>;
  /** Project 内の画像。見つからないときは null。 */
  readonly resolveImage: (target: string) => Promise<ExportImageAsset | null>;
  readonly modHooks?: ExportModHooks;
}

export interface BuiltPreview {
  readonly documentId: string;
  readonly revision: number;
  /** renderExportDocumentHtml の結果に、プレビュー専用の印の見た目を足したもの。 */
  readonly html: string;
  /** 「このままでは書き出せません」の理由。空なら書き出せる。 */
  readonly issues: readonly string[];
}

const PREVIEW_MARK_STYLE = ".preview-unresolved { color: #b00020; background: #fdecea; outline: 1px solid #f3b8b0; }";
const MARK_PATTERN = /〔(?:引用|画像|同期ブロック)：[^〕]*〕/gu;
const SYNCED_MARKER_PATTERN = /<!-- maginalia:synced-block [^\n]*?-->/gu;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function markUnresolved(html: string): string {
  const bodyAt = html.indexOf("<body>");
  if (bodyAt < 0) return html;
  const parts = html.slice(bodyAt).split(/(<[^>]*>)/gu);
  return `${html.slice(0, bodyAt)}${parts.map((part, index) => (
    index % 2 === 0 ? part.replace(MARK_PATTERN, (mark) => `<span class="preview-unresolved">${mark}</span>`) : part
  )).join("")}`;
}

/** The preview never navigates: links keep their text only. */
function neutralizeLinks(html: string): string {
  return html.replace(/<a href="[^"]*">/gu, "<a>");
}

function addStyle(html: string, css: string): string {
  return html.replace("</style></head>", `${css}\n</style></head>`);
}

/** 流す表示（ページに切らない）の本文幅。折り返し位置がページ表示と同じになるよう、用紙から余白を引く。 */
export function flowLayoutCss(settings: ExportPresentationSettings): string {
  const [short, long] = PAGE_DIMENSIONS[settings.paperSize];
  const [width, height] = settings.orientation === "portrait" ? [short, long] : [long, short];
  const { margins } = settings;
  const vertical = settings.writingMode === "vertical";
  const line = vertical ? height - margins.top - margins.bottom : width - margins.left - margins.right;
  return [
    "html { background: #f4f4f4; }",
    vertical
      ? `body { box-sizing: content-box; block-size: ${line}mm; padding: ${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm; background: #fff; }`
      : `body { box-sizing: content-box; inline-size: ${line}mm; margin: 0 auto; padding: ${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm; background: #fff; }`
  ].join("\n");
}

export function flowDocumentHtml(built: BuiltPreview, settings: ExportPresentationSettings): string {
  return addStyle(built.html, flowLayoutCss(settings));
}

function replaceOutsideCode(text: string, transform: (segment: string) => string): string {
  const lines = text.split(/\r?\n/u);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  let fence: { char: string; length: number } | null = null;
  return lines.map((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})/u.exec(line);
    if (fence !== null) {
      if (marker !== null && marker[1]![0] === fence.char && marker[1]!.length >= fence.length && line.slice(marker[0].length).trim() === "") fence = null;
      return line;
    }
    if (marker !== null) {
      fence = { char: marker[1]![0]!, length: marker[1]!.length };
      return line;
    }
    let out = "";
    let cursor = 0;
    while (cursor < line.length) {
      const tick = line.indexOf("`", cursor);
      if (tick < 0) { out += transform(line.slice(cursor)); break; }
      let tickEnd = tick;
      while (tickEnd < line.length && line[tickEnd] === "`") tickEnd += 1;
      const delim = line.slice(tick, tickEnd);
      let closeSearch = line.indexOf(delim, tickEnd);
      let found = -1;
      while (closeSearch >= 0) {
        let closeEnd = closeSearch;
        while (closeEnd < line.length && line[closeEnd] === "`") closeEnd += 1;
        if (closeEnd - closeSearch === delim.length) { found = closeEnd; break; }
        closeSearch = line.indexOf(delim, closeEnd);
      }
      if (found < 0) { out += transform(line.slice(cursor, tickEnd)); cursor = tickEnd; continue; }
      out += transform(line.slice(cursor, tick));
      out += line.slice(tick, found);
      cursor = found;
    }
    return out;
  }).join(eol);
}

function replaceMissingImages(text: string, missing: readonly string[]): string {
  return replaceOutsideCode(text, (segment) => {
    let output = segment;
    for (const target of missing) {
      const escaped = escapeRegExp(target);
      const mark = `〔画像：${target} が見つかりません〕`;
      output = output
        .replace(new RegExp(`!\\[\\[${escaped}(?:\\|[^\\]]*)?\\]\\]`, "gu"), () => mark)
        .replace(new RegExp(`!\\[[^\\]]*\\]\\(<?${escaped}>?(?:\\s+"[^"]*")?\\)`, "gu"), () => mark);
    }
    return output;
  });
}

function errorHtml(message: string): string {
  const escaped = message.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>body{font-family:sans-serif;color:#b00020;padding:1em}</style></head><body><p>${escaped}</p></body></html>`;
}

export async function buildExportPreview(input: PreviewBuildInput, deps: PreviewBuildDeps): Promise<BuiltPreview> {
  const issues: string[] = [];
  const citationNotation = input.settings.citationNotation;

  let composedText = input.currentText;
  if (deps.compose !== undefined) {
    try {
      const projection = await deps.compose(input.currentText, input.documentId);
      if (projection.kind === "composed") composedText = projection.text;
      else {
        issues.push(`同期ブロックを組み込めません: ${projection.message}`);
        composedText = replaceOutsideCode(composedText, (segment) => segment.replace(SYNCED_MARKER_PATTERN, "〔同期ブロック：組み込めませんでした〕"));
      }
    } catch {
      issues.push("同期ブロックを組み込めません");
      composedText = replaceOutsideCode(composedText, (segment) => segment.replace(SYNCED_MARKER_PATTERN, "〔同期ブロック：組み込めませんでした〕"));
    }
  }
  composedText = stripRetreatForExport(composedText);
  const snapshot = Object.freeze({ documentId: input.documentId, revision: input.revision, currentText: composedText });

  let resolution: ReviewerResolutionResult;
  try {
    resolution = await deps.resolveReferences({ text: composedText });
  } catch {
    resolution = { kind: "error", code: "reviewer-unavailable", message: "Reviewer に接続できません" } as ReviewerResolutionResult;
  }

  let quoteOverrides: Map<number, ExportQuoteOverride> | undefined;
  if (deps.modHooks !== undefined) {
    const quotes = planExportQuoteHookItems(snapshot, resolution, { citationNotation });
    if (quotes.length > 0) {
      try {
        const hooked = await deps.modHooks.transformQuotes(Object.freeze({ format: "pdf" as const, quotes }));
        quoteOverrides = new Map();
        for (const quote of hooked.output.quotes) {
          const original = quotes[quote.index];
          if (original === undefined) continue;
          const override: { text?: string; provenance?: string } = {};
          if (quote.text !== original.text) override.text = quote.text;
          if (quote.provenance !== original.provenance) override.provenance = quote.provenance;
          if (override.text !== undefined || override.provenance !== undefined) quoteOverrides.set(quote.index, override);
        }
      } catch {
        quoteOverrides = undefined;
      }
    }
  }

  let text: string;
  try {
    const rendered = renderResolvedMarkdown(snapshot, resolution, {
      citationNotation,
      mode: "preview",
      ...(quoteOverrides === undefined ? {} : { quoteOverrides })
    });
    if (rendered.kind !== "rendered") {
      return { documentId: input.documentId, revision: input.revision, html: errorHtml(rendered.message), issues: [...issues, rendered.message] };
    }
    text = rendered.text;
    for (const issue of rendered.issues ?? []) issues.push(issue.message);
  } catch {
    return { documentId: input.documentId, revision: input.revision, html: errorHtml("プレビューを組み立てられませんでした"), issues: [...issues, "プレビューを組み立てられませんでした"] };
  }

  if (deps.modHooks !== undefined) {
    try {
      const hooked = await deps.modHooks.transformDocument(Object.freeze({ format: "pdf" as const, text }));
      text = hooked.output.text;
    } catch {
      // A failing MOD hook leaves the document as the core rendered it, like the export.
    }
  }

  let html: string;
  try {
    // Images: resolve each referenced Project image; a missing one becomes a visible mark instead of stopping.
    let model = createExportDocumentModel(text);
    const targets = [...new Set(collectExportImageReferences(model))];
    const images = new Map<string, ExportImageAsset>();
    const missing: string[] = [];
    await Promise.all(targets.map(async (target) => {
      let asset: ExportImageAsset | null = null;
      try { asset = await deps.resolveImage(target); } catch { asset = null; }
      if (asset === null) missing.push(target);
      else images.set(target, asset);
    }));
    if (missing.length > 0) {
      issues.push(`見つからない画像が ${missing.length} 件あります`);
      text = replaceMissingImages(text, missing);
      model = createExportDocumentModel(text);
    }
    html = renderExportDocumentHtml(model, input.settings, images as ExportImageAssets);
  } catch (error) {
    const message = error instanceof Error ? error.message : "プレビューを組み立てられませんでした";
    return { documentId: input.documentId, revision: input.revision, html: errorHtml(message), issues: [...issues, message] };
  }
  html = addStyle(neutralizeLinks(markUnresolved(html)), PREVIEW_MARK_STYLE);
  return { documentId: input.documentId, revision: input.revision, html, issues };
}

const FONT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  mincho: "明朝",
  gothic: "ゴシック",
  "biz-ud-mincho": "BIZ UD明朝",
  "biz-ud-gothic": "BIZ UDゴシック",
  "sans-serif": "サンセリフ"
});
const NOTATION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  "author-date": "著者年",
  ibid: "前掲",
  full: "毎回完全"
});

/** 「A4 縦・縦書き・明朝 10.5pt・2 段・出典: 著者年」 */
export function summarizeExportSettings(settings: ExportPresentationSettings): string {
  return [
    `${settings.paperSize} ${settings.orientation === "portrait" ? "縦" : "横"}`,
    settings.writingMode === "vertical" ? "縦書き" : "横書き",
    `${FONT_LABELS[settings.bodyFont] ?? settings.bodyFont} ${settings.fontSize}pt`,
    ...(settings.columns > 1 ? [`${settings.columns} 段`] : []),
    `出典: ${NOTATION_LABELS[settings.citationNotation] ?? settings.citationNotation}`
  ].join("・");
}
