/** Image size (EDT-14, 2026-12-21): the size command and where it appears. Pure data. */
export const IMAGE_SIZE_CATEGORY = "執筆";

export const IMAGE_SIZE_COMMAND = Object.freeze({
  id: "maginalia.editor.setImageSize",
  title: "画像の大きさを変える…",
  description: "カーソルのある行の画像の大きさを、行の長さに対する割合（25%・50%・75%・100%・数値）で決めます。「元の大きさ」で指定を外します。記法は ![[画像|50%]] です。",
  keywords: ["image", "size", "width", "resize", "画像", "大きさ", "サイズ", "幅", "縮小", "拡大"],
  when: "editor.hasDocument"
} as const);

export const IMAGE_SIZE_MENU = Object.freeze([
  { id: "image-size.menu.media", location: "editor.media", command: IMAGE_SIZE_COMMAND.id, group: "media", order: 20 }
] as const);
