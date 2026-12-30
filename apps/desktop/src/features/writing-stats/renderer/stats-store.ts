/**
 * Where the writing record lives (0.2.14, #76): this PC's renderer storage (localStorage, inside the app's
 * userData), never a Project file and never sent anywhere. Writes are batched (at most every 2 seconds and on
 * page hide). A broken record is kept aside under another key and recording starts again; the manuscript is
 * never involved.
 */
import { EMPTY_WRITING_STATS, parseWritingStats, serializeWritingStats, type WritingStats } from "../shared/stats";

export const WRITING_STATS_KEY = "maginalia.writingStats.v1";
export const WRITING_STATS_PREFS_KEY = "maginalia.writingStats.prefs.v1";

export interface WritingStatsPrefs {
  readonly enabled: boolean;
  readonly titles: boolean;
  /** Show a short notice when a title is reached. */
  readonly notices: boolean;
  /** Id of the reached title the person displays. */
  readonly showcase: string | null;
}
const DEFAULT_PREFS: WritingStatsPrefs = Object.freeze({ enabled: true, titles: true, notices: true, showcase: null });

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface WritingStatsStore {
  get(): WritingStats;
  update(change: (stats: WritingStats) => WritingStats): void;
  flush(): void;
  clear(): void;
  /** Called after new counts were settled (the same batching as the writes), never on each key. */
  onSettled(listener: () => void): () => void;
  prefs(): WritingStatsPrefs;
  setPrefs(prefs: WritingStatsPrefs): void;
  /** A broken record was set aside when loading. */
  readonly recovered: boolean;
}

export function createWritingStatsStore(storage: StorageLike, options: { readonly now?: () => Date; readonly delayMs?: number; readonly schedule?: (callback: () => void, ms: number) => unknown } = {}): WritingStatsStore {
  let recovered = false;
  let stats: WritingStats = EMPTY_WRITING_STATS;
  try {
    const raw = storage.getItem(WRITING_STATS_KEY);
    if (raw !== null) {
      const parsed = parseWritingStats(raw);
      if (parsed === null) {
        storage.setItem(`${WRITING_STATS_KEY}.corrupt-${(options.now?.() ?? new Date()).toISOString()}`, raw);
        storage.removeItem(WRITING_STATS_KEY);
        recovered = true;
      } else {
        stats = parsed;
      }
    }
  } catch { recovered = true; }
  const readPrefs = (value: Partial<WritingStatsPrefs>): WritingStatsPrefs => Object.freeze({
    enabled: value.enabled !== false,
    titles: value.titles !== false,
    notices: value.notices !== false,
    showcase: typeof value.showcase === "string" ? value.showcase : null
  });
  const settled = new Set<() => void>();
  let prefs = DEFAULT_PREFS;
  try {
    const raw = storage.getItem(WRITING_STATS_PREFS_KEY);
    if (raw !== null) {
      prefs = readPrefs(JSON.parse(raw) as Partial<WritingStatsPrefs>);
    }
  } catch { /* defaults */ }
  let dirty = false;
  let scheduled = false;
  const schedule = options.schedule ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
  function flush(): void {
    scheduled = false;
    if (!dirty) return;
    dirty = false;
    try { storage.setItem(WRITING_STATS_KEY, serializeWritingStats(stats)); } catch { /* full storage: the next write tries again */ dirty = true; }
    for (const listener of [...settled]) listener();
  }
  return {
    get: () => stats,
    update(change) {
      if (!prefs.enabled) return;
      const next = change(stats);
      if (next === stats) return;
      stats = next;
      dirty = true;
      if (!scheduled) { scheduled = true; schedule(flush, options.delayMs ?? 2000); }
    },
    flush,
    clear() {
      stats = EMPTY_WRITING_STATS;
      dirty = false;
      try { storage.removeItem(WRITING_STATS_KEY); } catch { /* nothing more to do */ }
    },
    onSettled(listener) {
      settled.add(listener);
      return () => { settled.delete(listener); };
    },
    prefs: () => prefs,
    setPrefs(next) {
      prefs = readPrefs(next);
      try { storage.setItem(WRITING_STATS_PREFS_KEY, JSON.stringify(prefs)); } catch { /* stays for this session */ }
    },
    get recovered() { return recovered; }
  };
}
