/**
 * Renderer-side access to the Project bibliography (0.2.13, #57): loads `.maginalia/bibliography.json` through the
 * preload API, keeps one copy per Project, saves changes, and applies corrections and manual entries to a quotation
 * resolution so that export, 「Refresh References」 and the quotation attribution use the corrected values. A
 * Project without the file, or a failed load, changes nothing.
 */
import { applyBibliography, correctedSource, type SourceLike } from "../shared/apply";
import type { BibliographyPreloadApi } from "../shared/preload-api";
import { EMPTY_BIBLIOGRAPHY_FILE, type BibliographyFile } from "../shared/schema";

export interface ResolutionLike<S extends SourceLike> {
  readonly kind: string;
  readonly sources?: readonly S[];
  readonly resolved?: readonly { readonly source: S }[];
}

export type BibliographyLoad =
  | { readonly kind: "ok"; readonly file: BibliographyFile; readonly notice?: string }
  | { readonly kind: "read-only"; readonly file: BibliographyFile; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

export interface BibliographyService {
  load(projectId: string, fresh?: boolean): Promise<BibliographyLoad>;
  save(projectId: string, file: BibliographyFile): Promise<{ readonly kind: "saved" } | { readonly kind: "error"; readonly message: string }>;
  /** Corrections and included manual entries applied; any failure leaves the resolution as it was. */
  apply<S extends SourceLike, R extends ResolutionLike<S>>(projectId: string | null, resolution: R): Promise<R>;
}

export function createBibliographyService(api: BibliographyPreloadApi | undefined): BibliographyService {
  const cache = new Map<string, BibliographyFile>();
  async function load(projectId: string, fresh = false): Promise<BibliographyLoad> {
    if (api === undefined) return { kind: "error", message: "この環境では参考文献を扱えません。" };
    const cached = cache.get(projectId);
    if (cached !== undefined && !fresh) return { kind: "ok", file: cached };
    const result = await api.load(projectId).catch(() => ({ kind: "error" as const, message: "参考文献を読み込めませんでした。" }));
    if (result.kind === "ok") {
      cache.set(projectId, result.file);
      return { kind: "ok", file: result.file, ...(result.notice === undefined ? {} : { notice: result.notice === "quarantined" ? "壊れていた参考文献のファイルを退避し、空から始めました。" : "読めない項目を飛ばしました。" }) };
    }
    if (result.kind === "unsupported-version") return { kind: "read-only", file: EMPTY_BIBLIOGRAPHY_FILE, message: "新しい版の MAGINALIA が作った参考文献のファイルがあるため、読み書きしません。" };
    if (result.kind === "no-project") return { kind: "error", message: "Project を開いてから実行してください。" };
    return { kind: "error", message: result.message };
  }
  return {
    load,
    async save(projectId, file) {
      if (api === undefined) return { kind: "error", message: "この環境では参考文献を扱えません。" };
      const result = await api.save(projectId, file).catch(() => ({ kind: "error" as const, message: "参考文献を保存できませんでした。" }));
      if (result.kind === "saved") { cache.set(projectId, file); return { kind: "saved" }; }
      return { kind: "error", message: result.kind === "no-project" ? "Project を開いてから実行してください。" : result.message };
    },
    async apply(projectId, resolution) {
      if (projectId === null || resolution.kind !== "resolved" || resolution.sources === undefined) return resolution;
      const loaded = await load(projectId).catch(() => null);
      if (loaded === null || loaded.kind !== "ok") return resolution;
      const file = loaded.file;
      if (Object.keys(file.overrides).length === 0 && !file.manual.some((entry) => entry.include)) return resolution;
      return Object.freeze({
        ...resolution,
        sources: applyBibliography(resolution.sources, file),
        ...(resolution.resolved === undefined ? {} : { resolved: resolution.resolved.map((item) => Object.freeze({ ...item, source: correctedSource(item.source, file.overrides[item.source.id]) })) })
      });
    }
  };
}
