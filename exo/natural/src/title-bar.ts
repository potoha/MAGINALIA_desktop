/**
 * natural's top band is the window's title bar (design 5.1): the window buttons take the band's colours and height.
 * Core ignores this in a window with an ordinary frame.
 */
import type { ExoProtocol } from "@maginalia/exo-protocol";

type Canvas2d = Pick<CanvasRenderingContext2D, "fillStyle" | "fillRect" | "clearRect" | "getImageData">;

const hex = (parts: readonly number[]): string =>
  `#${parts.map((part) => Math.min(255, Math.max(0, Math.round(part))).toString(16).padStart(2, "0")).join("")}`;

/** `#rrggbb` of a CSS colour; `rgb()` is read directly, anything else (color-mix, oklch) is painted and read back. */
export function cssColorToHex(value: string, canvas: () => Canvas2d | null): string | null {
  const text = value.trim();
  if (/^#[0-9a-f]{6}$/iu.test(text)) return text.toLowerCase();
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/iu.exec(text);
  if (rgb !== null) {
    return rgb[4] !== undefined && Number.parseFloat(rgb[4]) === 0 ? null : hex([Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]);
  }
  const context = text === "" ? null : canvas();
  if (context === null) return null;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = "rgba(0,0,0,0)";
  context.fillStyle = text;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
  return alpha === 0 ? null : hex([red!, green!, blue!]);
}

/** Sends the header's colours and height now and after every change of theme or size. */
export function followTitleBar(exo: ExoProtocol, header: HTMLElement): () => void {
  const doc = header.ownerDocument;
  const view = doc.defaultView!;
  let context: CanvasRenderingContext2D | null | undefined;
  const canvas = (): CanvasRenderingContext2D | null => {
    if (context === undefined) {
      const element = doc.createElement("canvas");
      element.width = element.height = 1;
      context = element.getContext("2d", { willReadFrequently: true });
    }
    return context;
  };
  let timer: number | undefined;
  let sent = "";
  const send = (): void => {
    const style = view.getComputedStyle(header);
    const color = cssColorToHex(style.backgroundColor, canvas);
    const symbolColor = cssColorToHex(style.color, canvas);
    if (color === null || symbolColor === null) return;
    // Inside the band's lower border, so the line goes on under the window buttons.
    const height = header.clientHeight;
    const colors = { color, symbolColor, ...(height > 0 ? { height } : {}) };
    const signature = JSON.stringify(colors);
    if (signature === sent) return;
    sent = signature;
    exo.windows.setTitleBar(colors);
  };
  const later = (): void => {
    view.clearTimeout(timer);
    timer = view.setTimeout(send, 50);
  };
  // Theme, scheme and size setting are all written on <html>.
  const observer = new view.MutationObserver(later);
  observer.observe(doc.documentElement, { attributes: true });
  const offTheme = exo.theme.onDidChange(later);
  later();
  return () => {
    view.clearTimeout(timer);
    observer.disconnect();
    offTheme();
  };
}
