/**
 * Kana helpers for the command search: a command can be reached by typing its reading in romaji
 * ("hozon") or in hiragana / katakana ("ほぞん"), not only by its written name (「保存」).
 * Pure functions, no DOM, so the Command Palette and the file search can share them.
 */

/** Katakana to hiragana, one character for one character (so match positions in the original text stay valid). */
export function foldKana(value: string): string {
  let out = "";
  for (const character of value) {
    const code = character.codePointAt(0)!;
    // ァ(30A1)〜ヶ(30F6) → ぁ(3041)〜ゖ(3096); ヽヾ → ゝゞ. The long vowel mark ー is shared and stays.
    if ((code >= 0x30a1 && code <= 0x30f6) || code === 0x30fd || code === 0x30fe) out += String.fromCodePoint(code - 0x60);
    else out += character;
  }
  return out;
}

export function isKanaOnly(value: string): boolean {
  return value.length > 0 && /^[ぁ-ゖゝゞァ-ヶーヽヾ]+$/u.test(value);
}

// Longest-match table: Hepburn, Kunrei and Nihon-shiki spellings all work, because people type any of them.
const ROMAJI: Readonly<Record<string, string>> = (() => {
  const table: Record<string, string> = {};
  const row = (consonant: string, kana: readonly [string, string, string, string, string]): void => {
    ["a", "i", "u", "e", "o"].forEach((vowel, index) => { table[consonant + vowel] = kana[index]!; });
  };
  row("", ["あ", "い", "う", "え", "お"]);
  row("k", ["か", "き", "く", "け", "こ"]);
  row("s", ["さ", "し", "す", "せ", "そ"]);
  row("t", ["た", "ち", "つ", "て", "と"]);
  row("n", ["な", "に", "ぬ", "ね", "の"]);
  row("h", ["は", "ひ", "ふ", "へ", "ほ"]);
  row("m", ["ま", "み", "む", "め", "も"]);
  row("y", ["や", "い", "ゆ", "いぇ", "よ"]);
  row("r", ["ら", "り", "る", "れ", "ろ"]);
  row("w", ["わ", "うぃ", "う", "うぇ", "を"]);
  row("g", ["が", "ぎ", "ぐ", "げ", "ご"]);
  row("z", ["ざ", "じ", "ず", "ぜ", "ぞ"]);
  row("d", ["だ", "ぢ", "づ", "で", "ど"]);
  row("b", ["ば", "び", "ぶ", "べ", "ぼ"]);
  row("p", ["ぱ", "ぴ", "ぷ", "ぺ", "ぽ"]);
  row("f", ["ふぁ", "ふぃ", "ふ", "ふぇ", "ふぉ"]);
  row("j", ["じゃ", "じ", "じゅ", "じぇ", "じょ"]);
  row("c", ["か", "し", "く", "せ", "こ"]); // "ca/ci/cu/ce/co" as in some keyboards; "chi" is handled below
  row("l", ["ぁ", "ぃ", "ぅ", "ぇ", "ぉ"]);
  row("x", ["ぁ", "ぃ", "ぅ", "ぇ", "ぉ"]);
  row("v", ["ゔぁ", "ゔぃ", "ゔ", "ゔぇ", "ゔぉ"]);
  row("q", ["くぁ", "くぃ", "く", "くぇ", "くぉ"]);
  const yoon = (consonants: readonly string[], base: string): void => {
    for (const consonant of consonants) {
      table[`${consonant}ya`] = `${base}ゃ`;
      table[`${consonant}yu`] = `${base}ゅ`;
      table[`${consonant}yo`] = `${base}ょ`;
      table[`${consonant}yi`] = `${base}ぃ`;
      table[`${consonant}ye`] = `${base}ぇ`;
    }
  };
  yoon(["k"], "き");
  yoon(["g"], "ぎ");
  yoon(["s"], "し");
  yoon(["z", "j"], "じ");
  yoon(["t", "c"], "ち");
  yoon(["d"], "ぢ");
  yoon(["n"], "に");
  yoon(["h"], "ひ");
  yoon(["b"], "び");
  yoon(["p"], "ぴ");
  yoon(["m"], "み");
  yoon(["r"], "り");
  yoon(["f"], "ふ");
  yoon(["v"], "ゔ");
  Object.assign(table, {
    shi: "し", sha: "しゃ", shu: "しゅ", she: "しぇ", sho: "しょ",
    chi: "ち", cha: "ちゃ", chu: "ちゅ", che: "ちぇ", cho: "ちょ",
    tsu: "つ", tsa: "つぁ", tsi: "つぃ", tse: "つぇ", tso: "つぉ",
    thi: "てぃ", thu: "てゅ", dhi: "でぃ", dhu: "でゅ", twu: "とぅ", dwu: "どぅ",
    ltu: "っ", xtu: "っ", ltsu: "っ", xtsu: "っ", lya: "ゃ", lyu: "ゅ", lyo: "ょ", xya: "ゃ", xyu: "ゅ", xyo: "ょ",
    lwa: "ゎ", xwa: "ゎ", nn: "ん", "n'": "ん", "-": "ー"
  });
  return Object.freeze(table);
})();

const CONSONANTS = "bcdfghjklmpqrstvwxyz";
const MAX_UNIT = 4;

/**
 * Converts what a person types in romaji into hiragana.
 * - Returns `null` if the text is not romaji (digits, symbols, or letter runs that cannot be a Japanese reading), so
 *   ordinary English queries ("save", "export") are not misread as Japanese.
 * - Unfinished input at the very end is tolerated while typing: "hoz" becomes "ほ" (the "z" is still pending), and a
 *   trailing "n" becomes "ん", so the list narrows as you type.
 */
export function romajiToHiragana(input: string): string | null {
  const text = input.normalize("NFKC").toLocaleLowerCase();
  if (text.length === 0 || !/^[a-z'-]+$/u.test(text)) return null;
  let out = "";
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    // Hepburn "tch" → っ + ch ("matcha" → まっちゃ); leave unfinished "tc"/"tch" pending.
    if (rest === "tc" || rest === "tch") break;
    if (/^tch[aiueoy]/u.test(rest)) {
      out += "っ";
      index += 1;
      continue;
    }
    // doubled consonant → っ ("kitte" → きって); "nn" and "n'" are handled by the table
    if (rest.length >= 2 && rest[0] === rest[1] && CONSONANTS.includes(rest[0]!) && rest[0] !== "n") {
      if (rest.length >= 3 && rest[2] === rest[0]) return null;
      if (rest.length === 2) break;
      out += "っ";
      index += 1;
      continue;
    }
    // "nn" before a vowel (or "y" followed by a vowel) is ん + na/nya-row ("konnichi" → こんにち, "honnya" → ほんにゃ).
    if (/^nn[aiueo]/u.test(rest) || /^nny[aiueo]/u.test(rest)) {
      out += "ん";
      index += 1;
      continue;
    }
    let matched = false;
    for (let length = Math.min(MAX_UNIT, rest.length); length >= 1; length -= 1) {
      const kana = ROMAJI[rest.slice(0, length)];
      if (kana !== undefined) {
        out += kana;
        index += length;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    if (rest === "ny") break;
    if (rest[0] === "n") {
      // "n" not followed by a vowel/y is ん ("hon" "honbun"); "n" at the very end also becomes ん while typing.
      out += "ん";
      index += 1;
      continue;
    }
    // Pending, unfinished unit at the end of the input ("hoz", "kak", "tsh"): ignore it.
    if (isPendingTail(rest)) break;
    return null;
  }
  return out.length === 0 || /^[ーっ]+$/u.test(out) ? null : out;
}

function isPendingTail(rest: string): boolean {
  if (rest.length > 3) return false;
  if (!/^[a-z]+$/u.test(rest)) return false;
  // Every letter must be a consonant or "y"/"h" that could begin a longer unit; a vowel can always complete one.
  if (!CONSONANTS.includes(rest[0]!)) return false;
  return Object.keys(ROMAJI).some((key) => key.startsWith(rest));
}

/**
 * The hiragana form a search token should also be tried as, or null when the token has no kana reading.
 * Kana typed directly ("ほぞん", "ホゾン") is folded to hiragana; romaji is converted. Short romaji that yields a single
 * kana ("a" → "あ", "ho" → "ほ") is ignored: it would match nearly every command.
 */
export function tokenToKana(token: string): string | null {
  const folded = foldKana(token.normalize("NFKC"));
  if (isKanaOnly(folded)) return folded;
  const kana = romajiToHiragana(token);
  if (kana === null || (Array.from(kana).length < 2 && token.length < 3)) return null;
  return kana;
}
