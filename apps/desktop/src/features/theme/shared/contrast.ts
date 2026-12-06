/**
 * WCAG 2.x contrast ratio for #rrggbb colors (THM-07). Used by the theme editor's contrast report and by the
 * tests that keep the bundled presets readable.
 */
function channel(value: number): number {
  const srgb = value / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(hex);
  if (!match) throw new Error(`Not a #rrggbb color: ${hex}`);
  const [r, g, b] = [match[1]!, match[2]!, match[3]!].map((part) => channel(Number.parseInt(part, 16)));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const [light, dark] = a > b ? [a, b] : [b, a];
  return (light + 0.05) / (dark + 0.05);
}

/** The pairs the editor reports, with the minimum each needs (4.5 for text, 3 for non-text UI). */
export interface ContrastPair {
  readonly id: string;
  readonly label: string;
  readonly foreground: string;
  readonly background: string;
  readonly minimum: number;
}

export const CONTRAST_PAIRS: readonly ContrastPair[] = Object.freeze([
  { id: "body", label: "本文の文字と面", foreground: "ink-primary", background: "surface", minimum: 4.5 },
  { id: "body-canvas", label: "本文の文字と背景", foreground: "ink-primary", background: "canvas", minimum: 4.5 },
  { id: "secondary", label: "補足の文字と面", foreground: "ink-secondary", background: "surface", minimum: 4.5 },
  { id: "input", label: "入力欄の文字", foreground: "ink-primary", background: "surface-input", minimum: 4.5 },
  { id: "accent", label: "アクセントと面", foreground: "accent", background: "surface", minimum: 4.5 },
  { id: "danger", label: "エラーの文字と面", foreground: "danger", background: "surface", minimum: 4.5 },
  { id: "on-accent", label: "アクセント上の文字", foreground: "on-emphasis", background: "accent", minimum: 4.5 },
  { id: "focus", label: "フォーカスの輪郭と面", foreground: "focus", background: "surface", minimum: 3 },
  { id: "border-strong", label: "強い罫線と面", foreground: "border-strong", background: "surface", minimum: 3 }
]);

export interface ContrastResult extends ContrastPair {
  readonly ratio: number;
  readonly pass: boolean;
}

export function checkContrast(colors: Readonly<Record<string, string>>): readonly ContrastResult[] {
  return CONTRAST_PAIRS.map((pair) => {
    const ratio = contrastRatio(colors[pair.foreground]!, colors[pair.background]!);
    return { ...pair, ratio, pass: ratio >= pair.minimum };
  });
}
