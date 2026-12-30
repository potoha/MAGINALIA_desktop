import { describe, expect, it } from "vitest";
import { plainMessage } from "./messages";

describe("plain messages", () => {
  it("says what core says in English in Japanese", () => {
    expect(plainMessage("Exported PDF: 本稿.pdf")).toBe("書き出しました：本稿.pdf");
    expect(plainMessage("Exporting DOCX…")).toBe("書き出しています…");
    expect(plainMessage("Export canceled.")).toBe("書き出しをやめました。");
    expect(plainMessage("Command failed: x")).toBe("うまくいきませんでした：x");
    expect(plainMessage(" Saved ")).toBe("保存しました");
  });

  it("leaves what it does not know as it is", () => {
    expect(plainMessage("保存先の空き容量がありません。")).toBe("保存先の空き容量がありません。");
  });
});
