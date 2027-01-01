import { describe, expect, it } from "vitest";
import { bandNoteMark, renderBandNotes, type NoteBandSpec } from "./note-bands";

const spec = (vertical: boolean, rule = true): NoteBandSpec => ({
  vertical, columns: 1, margins: { top: 25, right: 22, bottom: 25, left: 22 }, width: 166, height: 247,
  head: { max: 49.4, fontSize: 8 }, foot: { max: 49.4, fontSize: 9 }, rule
});

// NTF-01: how notes are marked for the top and foot of a page.
describe("note bands (NTF)", () => {
  it("leaves a text without such notes as it is", () => {
    expect(renderBandNotes("<p>本文</p>", spec(true), "serif")).toEqual({ body: "<p>本文</p>", attributes: "", style: "" });
    const horizontal = renderBandNotes(`<p>本文${bandNoteMark("foot", "足")}</p>`, spec(false), "serif");
    expect(horizontal).toEqual({ body: '<p>本文<span class="footnote">足</span></p>', attributes: "", style: "" });
  });

  it("lists 頭注 before the text and vertical 脚注 after it, each numbered from 1", () => {
    const { body, attributes } = renderBandNotes(`あ${bandNoteMark("foot", "f1")}い${bandNoteMark("head", "h1")}う${bandNoteMark("foot", "f2")}`, spec(true), "serif");
    expect(body.replace(/<[^>]*>/gu, "|").replace(/\|+/gu, "|")).toBe("|頭注|1|h1|あ|1|い|頭注|1|う|2|1|f1|2|f2|");
    expect(attributes).toContain("&quot;vertical&quot;:true");
  });

  it("numbers a note inside a note after the one it is in", () => {
    const { body } = renderBandNotes(bandNoteMark("head", `外${bandNoteMark("head", "内")}側`), spec(false), "serif");
    expect(body).toMatch(/data-band-note="head-1">.*外<sup class="note-call" data-band-call="head-2">.*<\/sup>側<\/p><p class="band-note" data-band-note="head-2">.*内<\/p>/u);
  });

  it("draws the line only when it is wanted", () => {
    const source = bandNoteMark("head", "注");
    expect(renderBandNotes(source, spec(false), "serif").style).toContain("border-top: 1px solid");
    expect(renderBandNotes(source, spec(false, false), "serif").style).toContain("border-top: 0 none");
  });
});
