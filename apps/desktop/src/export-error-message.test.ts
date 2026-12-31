import { describe, expect, it } from "vitest";
import { describeExportWriteError } from "./export-error-message";

const errno = (code: string, extra: Record<string, unknown> = {}): Error => Object.assign(new Error(`${code}: something`), { code, ...extra });

describe("describeExportWriteError (#116, FIX-02)", () => {
  it("names the cause for common file-system failures", () => {
    expect(describeExportWriteError(errno("EBUSY"), "docx")).toContain("他のアプリ");
    expect(describeExportWriteError(errno("EPERM"), "pdf")).toContain("書き込めませんでした");
    expect(describeExportWriteError(errno("EACCES"), "markdown")).toContain("権限");
    expect(describeExportWriteError(errno("ENOSPC"), "pdf")).toContain("空き容量");
    expect(describeExportWriteError(errno("ENOENT"), "markdown")).toContain("フォルダーが見つかりません");
    expect(describeExportWriteError(errno("EROFS"), "markdown")).toContain("読み取り専用");
  });
  it("names a path that is too long", () => {
    expect(describeExportWriteError(errno("ENAMETOOLONG"), "docx")).toContain("パスが長すぎます");
  });
  it("tells a converter that could not start apart from a missing folder", () => {
    expect(describeExportWriteError(errno("ENOENT", { syscall: "spawn pandoc" }), "docx")).toContain("Pandoc");
  });
  it("keeps a message already written for a person and falls back to the generic sentence", () => {
    expect(describeExportWriteError(new Error("PDFの準備に時間がかかっています。もう一度お試しください。"), "pdf")).toBe("PDFの準備に時間がかかっています。もう一度お試しください。");
    expect(describeExportWriteError(new Error("DOCX export contains an unresolved internal link."), "docx")).toBe("DOCXを書き出せませんでした。保存先を確認して、もう一度お試しください。");
    expect(describeExportWriteError("weird", "markdown")).toBe("Markdownを書き出せませんでした。保存先を確認して、もう一度お試しください。");
  });
  it("never puts a path in the message", () => {
    expect(describeExportWriteError(errno("EBUSY", { path: "C:\\\\Users\\\\me\\\\secret.docx" }), "docx")).not.toContain("secret");
  });
  it("never puts a path in the message for an uncommon error on a Japanese path", () => {
    const error = Object.assign(new Error("EIO: i/o error, open 'C:\\Users\\me\\原稿\\secret.docx'"), { code: "EIO" });
    expect(describeExportWriteError(error, "docx")).not.toContain("secret");
  });
  it("drops a Japanese message that holds an absolute path and keeps one with a Project-relative path", () => {
    for (const location of ["file:///tmp/secret.html", "'/home/me/secret.docx'", "\\\\server\\share\\secret.docx", "（D:/原稿/secret.docx）"]) {
      expect(describeExportWriteError(new Error(`PDFを組版できませんでした ${location}`), "pdf"), location).not.toContain("secret");
    }
    const relative = "Project内の画像「images/図/a.png」を確認できないため、書き出せませんでした。";
    expect(describeExportWriteError(new Error(relative), "docx")).toBe(relative);
  });
});
