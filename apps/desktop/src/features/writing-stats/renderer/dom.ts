import { TIER_LABELS, type Achievement } from "../shared/achievements";

export function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export const formatNumber = (value: number): string => value.toLocaleString("ja-JP");

/** A title's picture: a book-owner's seal with one or two characters. The frame shows the tier; the text beside it says it. */
export function sealElement(doc: Document, achievement: Achievement | null, reached: boolean): HTMLElement {
  const seal = el(doc, "span", "writing-stats-seal");
  for (const character of achievement?.seal ?? "？") seal.append(el(doc, "span", undefined, character));
  seal.dataset.reached = String(reached);
  if (achievement !== null) seal.dataset.tier = achievement.tier;
  seal.dataset.length = String(achievement?.seal.length ?? 1);
  seal.setAttribute("aria-hidden", "true");
  return seal;
}

export const tierLabel = (achievement: Achievement): string => TIER_LABELS[achievement.tier];
