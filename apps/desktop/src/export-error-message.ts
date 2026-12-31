/**
 * Cause-specific messages for a failed export write (#116). The export IPC used to answer one generic sentence for
 * every failure, so a locked file, a missing folder and a full disk all read the same. This maps the error the
 * writers throw to a sentence that says what to do. No Electron, no paths in the message.
 */
export type ExportWriteFormat = "markdown" | "pdf" | "docx";

const LABEL: Readonly<Record<ExportWriteFormat, string>> = Object.freeze({ markdown: "Markdown", pdf: "PDF", docx: "DOCX" });

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && typeof (error as { code?: unknown }).code === "string" ? (error as { code: string }).code : undefined;
}

function syscall(error: unknown): string {
  return typeof error === "object" && error !== null && typeof (error as { syscall?: unknown }).syscall === "string" ? (error as { syscall: string }).syscall : "";
}

/**
 * A drive letter, UNC, `file:` URL or rooted POSIX path. Project-relative paths do not match: a `/` after Japanese
 * letters counts only before a system root such as `home/`. A first folder may hold up to three spaces.
 */
const ABSOLUTE_PATH = /(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\[^\\\s]|file:|(?:^|[\s'"(（「『：:=、。])\/{1,2}(?:[^\s\/'"]+(?: [^\s\/'"]+){0,3}\/|[^\s\/'"]+\.[A-Za-z0-9]{1,8})|(?<=[぀-ヿ㐀-鿿])\/(?:home|Users|Volumes|tmp|var|etc|opt|usr|mnt|media|private|root|srv)\//u;

/** Messages the writers already wrote for a person (Japanese, e.g. the PDF time limit or an image problem) are kept. */
function isUserFacing(message: string): boolean {
  return /[぀-ヿ㐀-鿿]/u.test(message) && !ABSOLUTE_PATH.test(message);
}

export function describeExportWriteError(error: unknown, format: ExportWriteFormat): string {
  const label = LABEL[format];
  const code = errorCode(error);
  if (code !== undefined && syscall(error).startsWith("spawn")) {
    return format === "docx"
      ? "DOCX の変換に使う部品（Pandoc）を起動できませんでした。MAGINALIA を入れ直すか、Pandoc の場所を確認してください。"
      : `${label}を書き出す部品を起動できませんでした。MAGINALIA を入れ直してください。`;
  }
  switch (code) {
    case "EBUSY":
      return `保存先の${label}ファイルが他のアプリ（Word や PDF ビューアーなど）で開かれています。閉じてから、もう一度お試しください。`;
    case "EACCES":
    case "EPERM":
      return `保存先に書き込めませんでした（権限が無いか、他のアプリがファイルを使っています）。別の場所を選ぶか、ファイルを開いているアプリを閉じてください。`;
    case "ENOSPC":
      return "保存先の空き容量が足りません。空きを作るか、別の場所を選んでください。";
    case "EROFS":
      return "保存先は読み取り専用です。別の場所を選んでください。";
    case "ENOENT":
    case "ENOTDIR":
      return "保存先のフォルダーが見つかりません（移動・削除されたか、外付けドライブが外れた可能性があります）。もう一度、保存先を選んでください。";
    case "ENAMETOOLONG":
      return "保存先のパスが長すぎます。浅いフォルダーか短いファイル名を選んでください。";
    default:
      break;
  }
  if (error instanceof Error && isUserFacing(error.message)) return error.message;
  return `${label}を書き出せませんでした。保存先を確認して、もう一度お試しください。`;
}
