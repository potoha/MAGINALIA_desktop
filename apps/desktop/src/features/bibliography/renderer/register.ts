/**
 * Composition root of the Project bibliography commands (0.2.13, #57): 「参考文献の不足を確かめる」
 * 「参考文献を見る・直す…」「参考文献を手で追加…」. Corrections and manual entries are saved to the Project's
 * `.maginalia/bibliography.json` only; the Shelf and the Markdown are never written. Export and 「Refresh
 * References」 pick them up through the service's `apply` (wired in renderer/main.ts).
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { BIBLIOGRAPHY_CATEGORY, BIBLIOGRAPHY_COMMANDS } from "../manifest";
import { correctedSource, manualSource, missingFields, type SourceLike } from "../shared/apply";
import { cleanFields, hasFields, type BibliographyFile, type ManualBibliographyEntry } from "../shared/schema";
import { openBibliographyList, openEntryForm, type BibliographyListRow } from "./bibliography-dialogs";
import type { BibliographyService } from "./bibliography-service";
import "./bibliography.css";

export interface RegisterBibliographyDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly service: BibliographyService;
  readonly getProjectId: () => string | null;
  /** The active document's text, or null. */
  readonly getDocumentText: () => string | null;
  /** The sources of the quotations in `text` as the Shelf gives them (before corrections), or "unavailable". */
  readonly resolveSources: (text: string) => Promise<readonly SourceLike[] | "unavailable">;
  readonly reportStatus: (notice: { readonly level: "info" | "warning" | "error"; readonly message: string }) => void;
  readonly newId?: () => string;
}

type Target =
  | { readonly kind: "source"; readonly source: SourceLike }
  | { readonly kind: "manual"; readonly entry: ManualBibliographyEntry };

function describe(source: SourceLike): { label: string; detail: string } {
  const authors = source.authors.filter((author) => author.trim().length > 0).join("、");
  const label = source.title?.trim() ? `『${source.title}』` : source.url ?? "（題名なし）";
  const detail = [authors, source.publisher, source.publishedDate, source.type === "web" ? source.url : undefined].filter((value) => value !== undefined && value.length > 0).join("　");
  return { label, detail: detail.length > 0 ? detail : "（書誌の情報がありません）" };
}

function randomHex(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function registerBibliography(deps: RegisterBibliographyDeps): () => void {
  let running = false;
  const newId = deps.newId ?? (() => `manual:${randomHex()}`);

  async function loadFile(projectId: string): Promise<BibliographyFile> {
    const loaded = await deps.service.load(projectId, true);
    if (loaded.kind === "error") throw new Error(loaded.message);
    if (loaded.kind === "read-only") throw new Error(loaded.message);
    if (loaded.notice) deps.reportStatus({ level: "warning", message: loaded.notice });
    return loaded.file;
  }

  async function save(projectId: string, file: BibliographyFile, message: string): Promise<void> {
    const saved = await deps.service.save(projectId, file);
    if (saved.kind === "error") throw new Error(saved.message);
    deps.reportStatus({ level: "info", message });
  }

  /** Sources of the active document (deduplicated), and whether the Shelf could be asked. */
  async function documentSources(): Promise<{ sources: SourceLike[]; unavailable: boolean }> {
    const text = deps.getDocumentText();
    if (text === null || !text.includes("<!-- maginalia:quote-ref ")) return { sources: [], unavailable: false };
    const resolved = await deps.resolveSources(text).catch(() => "unavailable" as const);
    if (resolved === "unavailable") return { sources: [], unavailable: true };
    const unique = new Map<string, SourceLike>();
    for (const source of resolved) if (!unique.has(source.id)) unique.set(source.id, source);
    return { sources: [...unique.values()], unavailable: false };
  }

  function rows(file: BibliographyFile, sources: readonly SourceLike[], onlyMissing: boolean): BibliographyListRow<Target>[] {
    const out: BibliographyListRow<Target>[] = [];
    for (const source of sources) {
      const corrected = correctedSource(source, file.overrides[source.id]);
      const missing = missingFields(corrected);
      if (onlyMissing && missing.length === 0) continue;
      const { label, detail } = describe(corrected);
      out.push({ label: `${label}${file.overrides[source.id] ? "（この Project で直した書誌）" : ""}`, detail, missing, value: { kind: "source", source } });
    }
    for (const entry of file.manual) {
      const shown = manualSource(entry);
      const missing = missingFields(shown);
      if (onlyMissing && (missing.length === 0 || !entry.include)) continue;
      const { label, detail } = describe(shown);
      out.push({ label: `${label}（手で追加${entry.include ? "" : "・書き出しに入れない"}）`, detail, missing, value: { kind: "manual", entry } });
    }
    return out;
  }

  async function editTarget(projectId: string, target: Target): Promise<void> {
    const file = await loadFile(projectId);
    if (target.kind === "source") {
      const current = file.overrides[target.source.id] ?? {};
      const result = await openEntryForm(deps.document, {
        title: "参考文献の書誌を直す",
        help: "直した値はこの Project の参考文献と引用の表示にだけ使います。Shelf の記録は変えません。空の欄は Shelf の値（薄い字）のままです。",
        fields: current,
        original: { ...(target.source.title ? { title: target.source.title } : {}), authors: target.source.authors, ...(target.source.publisher ? { publisher: target.source.publisher } : {}), ...(target.source.publishedDate ? { publishedDate: target.source.publishedDate } : {}), ...(target.source.url ? { url: target.source.url } : {}) },
        resettable: file.overrides[target.source.id] !== undefined
      });
      if (result === null || result.action === "remove") return;
      const overrides = { ...file.overrides };
      if (result.action === "reset") {
        delete overrides[target.source.id];
        await save(projectId, { ...file, overrides }, "書誌を Shelf の値に戻しました。");
        return;
      }
      const fields = cleanFields(result.fields);
      if (hasFields(fields)) overrides[target.source.id] = fields; else delete overrides[target.source.id];
      await save(projectId, { ...file, overrides }, "参考文献の書誌を直しました（この Project だけ）。");
      return;
    }
    const entry = file.manual.find((item) => item.id === target.entry.id);
    if (entry === undefined) throw new Error("この参考文献は、もうありません（ほかの窓で消された可能性があります）。");
    const result = await openEntryForm(deps.document, {
      title: "手で追加した参考文献を直す",
      help: "この Project の参考文献の一覧に入ります。",
      fields: entry,
      manual: { kind: entry.kind, include: entry.include, removable: true }
    });
    if (result === null || result.action === "reset") return;
    if (result.action === "remove") {
      await save(projectId, { ...file, manual: file.manual.filter((item) => item.id !== entry.id) }, "手で追加した参考文献を消しました。");
      return;
    }
    const fields = cleanFields(result.fields);
    const next: ManualBibliographyEntry = Object.freeze({ id: entry.id, kind: result.kind ?? entry.kind, include: result.include ?? entry.include, ...fields });
    await save(projectId, { ...file, manual: file.manual.map((item) => item.id === entry.id ? next : item) }, "手で追加した参考文献を直しました。");
  }

  async function guarded(task: () => Promise<void>): Promise<void> {
    if (running) return;
    running = true;
    try { await task(); } finally { running = false; }
  }

  function projectIdOrThrow(): string {
    const projectId = deps.getProjectId();
    if (projectId === null) throw new Error("Project を開いてから実行してください。");
    return projectId;
  }

  const listAndEdit = (onlyMissing: boolean) => guarded(async () => {
    const projectId = projectIdOrThrow();
    const file = await loadFile(projectId);
    const { sources, unavailable } = await documentSources();
    const list = rows(file, sources, onlyMissing);
    if (unavailable) deps.reportStatus({ level: "warning", message: "Shelf を確かめられなかったため、引用の出典は一覧に入れていません。" });
    if (list.length === 0) {
      deps.reportStatus(unavailable ? { level: "warning", message: "Shelf を確かめられなかったため、引用の出典を調べられませんでした。手で追加した参考文献には不足はありません。" }
        : { level: "info", message: onlyMissing ? "参考文献に足りない項目はありません。" : "この文書の出典も、手で追加した参考文献もありません。「参考文献を手で追加…」で追加できます。" });
      return;
    }
    const missingCount = list.filter((row) => row.missing.length > 0).length;
    const picked = await openBibliographyList(deps.document, onlyMissing ? "参考文献の不足" : "参考文献を見る・直す",
      onlyMissing ? `足りない項目のある参考文献が ${list.length} 件あります。選ぶと直せます。` : `${list.length} 件（うち足りない項目のあるもの ${missingCount} 件）。選ぶと直せます。`, list);
    if (picked !== null) await editTarget(projectId, picked);
  });

  const addManual = () => guarded(async () => {
    const projectId = projectIdOrThrow();
    const file = await loadFile(projectId);
    const result = await openEntryForm(deps.document, {
      title: "参考文献を手で追加",
      help: "Shelf に無い文献を、この Project の参考文献として追加します。書き出しの参考文献の一覧に入ります。",
      fields: {},
      manual: { kind: "book", include: true, removable: false }
    });
    if (result === null || result.action !== "save") return;
    const fields = cleanFields(result.fields);
    if (fields.title === undefined && fields.url === undefined) throw new Error("題名か URL のどちらかが要ります。追加しませんでした。");
    const entry: ManualBibliographyEntry = Object.freeze({ id: newId(), kind: result.kind ?? "book", include: result.include ?? true, ...fields });
    await save(projectId, { ...file, manual: [...file.manual, entry] }, "参考文献を追加しました（この Project の書き出しの参考文献に入ります）。");
  });

  const handlers: Record<string, () => Promise<void>> = {
    "maginalia.bibliography.check": () => listAndEdit(true),
    "maginalia.bibliography.edit": () => listAndEdit(false),
    "maginalia.bibliography.addManual": addManual
  };
  const disposers = BIBLIOGRAPHY_COMMANDS.map((command) => deps.commandRegistry.register({
    id: command.id,
    title: command.title,
    description: command.description,
    category: BIBLIOGRAPHY_CATEGORY,
    keywords: command.keywords,
    when: command.when
  }, handlers[command.id]!));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
