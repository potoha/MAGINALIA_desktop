/** MOD manager manifest (0.2.17): module id and palette commands. Pure data. */
export const MOD_MANAGER_FEATURE_ID = "maginalia.modManager";
export const MOD_MANAGER_COMMAND_CATEGORY = "MOD";

export const MOD_MANAGER_COMMANDS = Object.freeze([
  {
    id: "maginalia.mods.manage",
    title: "MOD の一覧と管理…",
    description: "導入した MOD の一覧を開き、有効・無効の切り替えと削除をします。",
    keywords: ["mod", "mods", "plugin", "extension", "MOD", "拡張", "一覧", "管理", "有効", "無効", "もっど"]
  },
  {
    id: "maginalia.mods.installFolder",
    title: "MOD を導入する（フォルダから）…",
    description: "maginalia.mod.json のある MOD のフォルダを選んで導入します。",
    keywords: ["mod", "install", "folder", "MOD", "導入", "インストール", "追加", "フォルダ"]
  },
  {
    id: "maginalia.mods.installZip",
    title: "MOD を導入する（ZIP から）…",
    description: "MOD の ZIP ファイルを選んで導入します。",
    keywords: ["mod", "install", "zip", "MOD", "導入", "インストール", "追加", "ZIP"]
  },
  {
    id: "maginalia.mods.toggle",
    title: "MOD を有効・無効にする…",
    description: "MOD を選んで、有効と無効を切り替えます。",
    keywords: ["mod", "enable", "disable", "toggle", "MOD", "有効", "無効", "切り替え", "オン", "オフ"]
  },
  {
    id: "maginalia.mods.remove",
    title: "MOD を削除する…",
    description: "MOD を選んで、そのフォルダをごみ箱へ移します。",
    keywords: ["mod", "remove", "uninstall", "delete", "MOD", "削除", "アンインストール", "ごみ箱"]
  }
] as const);
