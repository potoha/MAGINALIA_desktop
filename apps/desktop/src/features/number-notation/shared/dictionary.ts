/**
 * Dictionaries for the number notation commands (0.2.18).
 *
 * - exclude (除外): idioms whose kanji numerals are words, not numbers (一般, 統一, 七五三). A candidate that
 *   overlaps an occurrence is never offered.
 * - ask (尋ねる): words that read both ways (一番よい / 1番目, 一度). They are offered with "そのまま" as the
 *   default answer.
 * The user's own entries are added to the built-in ones and can also remove a built-in entry with a leading
 * "-" (for example "-一度" makes 一度 an ordinary candidate again).
 */

export const BUILTIN_EXCLUDE: readonly string[] = Object.freeze([
  // 一
  "一般", "一緒", "一応", "一層", "一切", "一体", "一方", "一致", "一斉", "一連", "一環", "一端", "一律", "一貫", "一旦", "一向",
  "一段と", "一筋", "一流", "一角", "一抹", "一様", "一同", "一帯", "一挙", "一掃", "一新", "一変", "一転", "一瞬", "一息", "一言",
  "一見", "一目", "一心", "一生", "一生懸命", "一所懸命", "一途", "一義", "一元", "一口", "一手", "一服", "一礼", "一存", "一考",
  "一助", "一因", "一例", "一員", "一家言", "一家", "一門", "一派", "一味", "一族", "一党", "一座", "一献", "一興", "一品",
  "一長一短", "一喜一憂", "一石二鳥", "一朝一夕", "一期一会", "一騎当千", "一網打尽", "一進一退", "一挙両得", "一刀両断", "一部始終",
  "一目瞭然", "一心同体", "一触即発", "一攫千金", "一字一句", "一言一句", "一人前", "一人称", "一人っ子", "一枚岩", "一本化", "一本調子",
  "一辺倒", "一段落", "一張羅", "一味違", "一入", "一昨日", "一昨年", "一寸", "一頃", "一際", "一頻り", "一先ず", "一通り", "一時的",
  "統一", "唯一", "同一", "単一", "均一", "画一", "随一", "逐一", "万一", "第一人者", "十人十色", "一二を争", "不一致", "択一", "専一",
  "合一", "帰一", "純一", "一意", "一義的", "一元的", "一律に", "一様に", "一応の", "一大",
  // 二・三・四・五…
  "二人三脚", "二枚目", "二枚舌", "二の舞", "二の次", "二の足", "二束三文", "二律背反", "不二", "無二", "唯一無二", "二重", "二元論",
  "三味線", "三角", "三日月", "三昧", "三人称", "三拍子", "三つ巴", "三寒四温", "三々五々", "三位一体", "再三", "七五三",
  "四季", "四方", "四角", "四苦八苦", "四六時中", "四面楚歌", "四捨五入", "四天王",
  "五分五分", "五月雨", "五里霧中", "五臓六腑", "五十歩百歩", "五月蝿", "五感", "五輪",
  "六法", "六本木", "七夕", "七転八倒", "七転び八起き", "七変化", "七福神", "八百屋", "八百長", "八方美人", "八方塞", "八百万", "八重",
  "九分九厘", "九死に一生", "十中八九", "十二分", "十八番", "十字", "十字架", "十人並", "十把一絡", "百姓", "百科", "百貨店",
  "百戦錬磨", "百発百中", "百人一首", "百も承知", "千差万別", "千載一遇", "千代", "千秋楽", "千鳥", "海千山千", "一騎当千", "万全", "万能",
  "万歳", "万事", "万人", "万一", "万物", "万葉", "万年筆", "万国", "万博", "万引", "億劫", "数十", "数百", "数千", "数万", "幾千", "何十",
  "何百", "何千", "何万", "千葉", "九州", "四国", "三重", "三河", "八王子", "十和田", "三陸", "九十九里", "四十九日", "八十八夜", "五十音", "十干", "十二支", "二十四節気", "七草", "三十路", "四十路", "二十歳"
]);

export const BUILTIN_ASK: readonly string[] = Object.freeze([
  "一番", "一度", "一人", "一時", "一部", "一つ", "一日", "一種", "一点", "一世", "一代", "一等", "一席", "一回", "一本", "一枚", "一個",
  "一歩", "一線", "一級", "一位", "一次", "一層目", "一年", "一月", "二つ", "三つ", "四つ", "五つ", "六つ", "七つ", "八つ", "九つ", "二人",
  "第一", "第二", "第三", "一方的", "十分", "一行", "一面"
]);

export interface UserDictionary {
  readonly exclude: readonly string[];
  readonly ask: readonly string[];
}

export const EMPTY_USER_DICTIONARY: UserDictionary = Object.freeze({ exclude: [], ask: [] });

/** One entry per line; blank lines and lines starting with # are ignored. */
export function parseDictionaryLines(text: string): string[] {
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line === "-") continue;
    seen.add(line);
  }
  return [...seen];
}

export function restoreUserDictionary(value: unknown): UserDictionary {
  if (typeof value !== "object" || value === null) return EMPTY_USER_DICTIONARY;
  const record = value as Record<string, unknown>;
  const list = (item: unknown): string[] => (Array.isArray(item) ? item.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "").map((entry) => entry.trim()) : []);
  return { exclude: [...new Set(list(record.exclude))], ask: [...new Set(list(record.ask))] };
}

export interface EffectiveDictionary {
  readonly exclude: readonly string[];
  readonly ask: readonly string[];
}

function merge(builtin: readonly string[], user: readonly string[]): string[] {
  const removed = new Set(user.filter((entry) => entry.startsWith("-")).map((entry) => entry.slice(1)));
  const added = user.filter((entry) => !entry.startsWith("-"));
  return [...new Set([...builtin, ...added])].filter((entry) => !removed.has(entry) && entry !== "");
}

export function effectiveDictionary(user: UserDictionary = EMPTY_USER_DICTIONARY): EffectiveDictionary {
  const exclude = merge(BUILTIN_EXCLUDE, user.exclude);
  // A word the user asked to exclude is not also asked about; "-一度" in exclude removes nothing from ask.
  const excluded = new Set(exclude);
  const ask = merge(BUILTIN_ASK, [...user.ask, ...user.exclude.filter((entry) => entry.startsWith("-"))]).filter((entry) => !excluded.has(entry));
  return { exclude, ask };
}

/** Ranges of every occurrence of every word, sorted by start. */
export function occurrences(text: string, words: readonly string[]): { start: number; end: number; word: string }[] {
  const result: { start: number; end: number; word: string }[] = [];
  for (const word of words) {
    if (word === "") continue;
    let from = 0;
    for (;;) {
      const index = text.indexOf(word, from);
      if (index < 0) break;
      result.push({ start: index, end: index + word.length, word });
      from = index + 1;
    }
  }
  return result.sort((a, b) => a.start - b.start || b.end - a.end);
}
