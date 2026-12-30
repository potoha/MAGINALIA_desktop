/** The layouts that come with natural (design 6.3), as data. Each section is a list of panel ids kept as tabs. */
import { documentSlot } from "./format";
import { normalize, toGrid, type Tree, type TreeLeaf } from "./tree";
import { DOCUMENT_COMPONENT, LAYOUT_TAB_COMPONENT, PANEL_COMPONENT, type DockLayout, type PanelState } from "./types";

export interface BundledLayout {
  readonly name: string;
  readonly left: readonly (readonly string[])[];
  readonly right: readonly (readonly string[])[];
  /** Tabs of the bottom pane (it is never split). */
  readonly bottom: readonly string[];
  /** Document frames side by side. */
  readonly documents: 1 | 2;
  readonly leftWidth: number;
  readonly rightWidth: number;
}

const BOTTOM_HEIGHT = 150;

// 検索結果・引用の一覧 have no panel yet; 注と引用 stands for the quotation list.
export const BUNDLED_LAYOUTS = {
  writing: { name: "執筆", left: [["workspace"], ["outline"]], right: [["library", "references", "properties"], ["record", "export", "historyTree"]], bottom: ["preflight"], documents: 1, leftWidth: 280, rightWidth: 320 },
  collecting: { name: "引用集め", left: [["workspace"]], right: [["library", "intake"]], bottom: ["references"], documents: 1, leftWidth: 260, rightWidth: 440 },
  proofreading: { name: "校正", left: [["outline"]], right: [["references", "preflight"]], bottom: [], documents: 2, leftWidth: 240, rightWidth: 320 },
  manuscript: { name: "原稿だけ", left: [], right: [], bottom: [], documents: 1, leftWidth: 0, rightWidth: 0 }
} as const satisfies Readonly<Record<string, BundledLayout>>;

export type BundledLayoutId = keyof typeof BUNDLED_LAYOUTS;

/** The bundled layout as a dock arrangement for a window of this size. */
export function bundledDock(layout: BundledLayout, width: number, height: number): DockLayout {
  const panels: Record<string, PanelState> = {};
  let groups = 0;
  const leaf = (views: readonly string[], size: number, component: string): TreeLeaf => {
    for (const id of views) panels[id] = { id, contentComponent: component, tabComponent: LAYOUT_TAB_COMPONENT };
    groups += 1;
    return { leaf: { id: `bundled-${groups}`, views, activeView: views[0]! }, size, hidden: false };
  };
  const column = (sections: readonly (readonly string[])[], size: number): Tree[] => (sections.length === 0 ? [] : [
    { dir: "v", size, children: sections.map((views) => leaf(views, Math.floor(height / sections.length), PANEL_COMPONENT)) }
  ]);
  const middleWidth = Math.max(200, width - layout.leftWidth - layout.rightWidth);
  const documents: Tree = {
    dir: "h", size: height,
    children: Array.from({ length: layout.documents }, (_value, index) => leaf([documentSlot(index)], Math.floor(middleWidth / layout.documents), DOCUMENT_COMPONENT))
  };
  const bottomHeight = layout.bottom.length === 0 ? 0 : Math.min(BOTTOM_HEIGHT, Math.floor(height / 4));
  const left = column(layout.left, layout.leftWidth);
  const middle: Tree = {
    dir: "v", size: middleWidth,
    children: [{ ...documents, size: height - bottomHeight }, ...(bottomHeight === 0 ? [] : [leaf(layout.bottom, bottomHeight, PANEL_COMPONENT)])]
  };
  const right = column(layout.right, layout.rightWidth);
  return { grid: toGrid(normalize({ dir: "h", size: height, children: [...left, middle, ...right] })!, width, height), panels };
}
