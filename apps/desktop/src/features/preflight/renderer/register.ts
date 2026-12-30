/**
 * Composition root of the pre-export check (0.2.9, #123). The renderer entry calls it once. The command reads
 * the active document, asks the resolver which QuoteRefs fail (the same resolver as Preview and export), lists
 * the issues, and moves the cursor to the chosen one. It never edits the manuscript.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { PREFLIGHT_CATEGORY, PREFLIGHT_COMMANDS } from "../manifest";
import { collectPreflightIssues, type LongInlineQuote, type PreflightIssue, type QuoteProblem } from "../shared/preflight";
import { openPreflightDialog } from "./preflight-dialog";
import "./preflight.css";

export interface PreflightWritingPort {
  getDocumentState(): { readonly documentId: string; readonly revision: number; readonly currentText: string } | null;
  revealRange(range: { readonly start: number; readonly end: number }): boolean;
}

export interface RegisterPreflightDeps {
  readonly document: Document;
  readonly commandRegistry: CommandRegistry;
  readonly writing: PreflightWritingPort;
  /** QuoteRef problems in `text`, or "unavailable" when the resolver could not run. */
  readonly quoteProblems: (text: string) => Promise<readonly QuoteProblem[] | "unavailable" | QuoteCheck>;
}

/** The resolver's answer with the resolved inline quotations that are too long (0.2.9, D-QIN-06). */
export interface QuoteCheck {
  readonly problems: readonly QuoteProblem[];
  readonly longInline: readonly LongInlineQuote[];
}

export function registerPreflight(deps: RegisterPreflightDeps): () => void {
  const run = async (): Promise<readonly PreflightIssue[] | null> => {
    const state = deps.writing.getDocumentState();
    if (state === null) return null;
    let problems: readonly QuoteProblem[] | "unavailable";
    let longInline: readonly LongInlineQuote[] = [];
    try {
      const answer = await deps.quoteProblems(state.currentText);
      if (answer === "unavailable" || Array.isArray(answer)) {
        problems = answer as readonly QuoteProblem[] | "unavailable";
      } else {
        problems = (answer as QuoteCheck).problems;
        longInline = (answer as QuoteCheck).longInline;
      }
    } catch {
      problems = "unavailable";
    }
    const issues = collectPreflightIssues(state.currentText, problems, longInline);
    const chosen = await openPreflightDialog(deps.document, issues);
    if (chosen?.range == null) return issues;
    const current = deps.writing.getDocumentState();
    // The cursor moves only if the document is still the one that was checked.
    if (current !== null && current.documentId === state.documentId && current.revision === state.revision) {
      deps.writing.revealRange(chosen.range);
    } else {
      throw new Error("チェックの後に原稿が変わったため、移動しませんでした。もう一度チェックしてください。");
    }
    return issues;
  };
  const disposers = PREFLIGHT_COMMANDS.map((command) => deps.commandRegistry.register({
    id: command.id, title: command.title, description: command.description,
    category: PREFLIGHT_CATEGORY, keywords: command.keywords, when: command.when
  }, async () => { await run(); }));
  return () => { for (const dispose of disposers.splice(0).reverse()) dispose(); };
}
