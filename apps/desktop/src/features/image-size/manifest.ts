/** Image size (EDT-14, 2026-12-21): the size command and where it appears. Pure data. */
export const IMAGE_SIZE_CATEGORY = "執筆";

export const IMAGE_SIZE_COMMAND = Object.freeze({
  id: "maginalia.editor.setImageSize",
  title: "画像の大きさを変える…",
  description: "カーソルのある行の画像の大きさを、行の長さに対する割合（25%・50%・75%・100%・数値）で決めます。「元の大きさ」で指定を外します。記法は ![[画像|50%]] です。",
  keywords: ["image", "size", "width", "resize", "画像", "大きさ", "サイズ", "幅", "縮小", "拡大"],
  when: "editor.hasDocument"
} as const);

/**
 * Image alignment (EDT-16): one image's alignment, from its right-click menu. It is written to the document's
 * properties (front matter `image-align`), not into the body; the whole document's default is in the Properties panel.
 */
export const IMAGE_ALIGN_COMMANDS = Object.freeze([
  {
    id: "maginalia.editor.alignImageLeft", align: "left", title: "この画像を左に揃える",
    description: "カーソルのある行の画像を、組版（PDF・プレビュー・DOCX）で行の左（縦書きでは上）に揃えます。揃えは本文ではなく文書のプロパティに記録します。",
    keywords: ["image", "align", "left", "画像", "揃え", "左揃え", "配置"]
  },
  {
    id: "maginalia.editor.alignImageCenter", align: "center", title: "この画像を中央に揃える",
    description: "カーソルのある行の画像を、組版（PDF・プレビュー・DOCX）で行の中央に揃えます。揃えは本文ではなく文書のプロパティに記録します。",
    keywords: ["image", "align", "center", "画像", "揃え", "中央揃え", "センタリング", "配置"]
  },
  {
    id: "maginalia.editor.alignImageRight", align: "right", title: "この画像を右に揃える",
    description: "カーソルのある行の画像を、組版（PDF・プレビュー・DOCX）で行の右（縦書きでは下）に揃えます。揃えは本文ではなく文書のプロパティに記録します。",
    keywords: ["image", "align", "right", "画像", "揃え", "右揃え", "配置"]
  },
  {
    id: "maginalia.editor.alignImageDefault", align: null, title: "この画像の揃えを文書の設定に戻す",
    description: "この画像だけの揃えを外し、文書全体の「画像の揃え」（プロパティ）に従わせます。",
    keywords: ["image", "align", "reset", "画像", "揃え", "戻す", "既定"]
  }
] as const);

export const IMAGE_SIZE_MENU = Object.freeze([
  { id: "image-size.menu.media", location: "editor.media", command: IMAGE_SIZE_COMMAND.id, group: "media", order: 20 },
  { id: "image-align.menu.left", location: "editor.media", command: "maginalia.editor.alignImageLeft", group: "media-align", order: 30 },
  { id: "image-align.menu.center", location: "editor.media", command: "maginalia.editor.alignImageCenter", group: "media-align", order: 31 },
  { id: "image-align.menu.right", location: "editor.media", command: "maginalia.editor.alignImageRight", group: "media-align", order: 32 },
  { id: "image-align.menu.default", location: "editor.media", command: "maginalia.editor.alignImageDefault", group: "media-align", order: 33 }
] as const);
