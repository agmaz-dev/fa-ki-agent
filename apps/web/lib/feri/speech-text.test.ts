import { describe, expect, it } from "vitest";
import {
  expandAbbreviations,
  pcm16ToFloat,
  stripStreamingCodeBlocks,
  takeCompleteSentences,
  takeFirstClause,
} from "./speech-text";

describe("expandAbbreviations", () => {
  it("speaks common German abbreviations in full", () => {
    expect(expandAbbreviations("Obst, z. B. Äpfel, d.h. gesund, bzw. lecker usw.")).toBe(
      "Obst, zum Beispiel Äpfel, das heißt gesund, beziehungsweise lecker und so weiter",
    );
    expect(expandAbbreviations("Z. B. so, ca. 5 Mio. Euro, vgl. Nr. 3")).toBe(
      "Zum Beispiel so, circa 5 Millionen Euro, vergleiche Nummer 3",
    );
  });

  it("leaves word endings alone", () => {
    expect(expandAbbreviations("Das Herz. Bald kurz. Bitte")).toBe("Das Herz. Bald kurz. Bitte");
  });
});

describe("takeCompleteSentences", () => {
  it("waits when the buffer ends in a possible abbreviation", () => {
    expect(takeCompleteSentences("Es gibt viele Sorten Obst, z. ")).toEqual({
      sentences: [],
      rest: "Es gibt viele Sorten Obst, z. ",
    });
  });

  it("splits finished sentences and keeps the unfinished tail", () => {
    expect(takeCompleteSentences("Das ist der erste Satz. Und hier kommt")).toEqual({
      sentences: ["Das ist der erste Satz."],
      rest: "Und hier kommt",
    });
  });

  it("does not split an expanded abbreviation", () => {
    const text = expandAbbreviations("Es gibt viele Sorten, z. B. Äpfel und Birnen. Weiter");
    expect(takeCompleteSentences(text).sentences).toEqual(["Es gibt viele Sorten, zum Beispiel Äpfel und Birnen."]);
  });
});

describe("takeFirstClause", () => {
  it("starts at the first comma after a few words", () => {
    expect(takeFirstClause("Gute Frage, die ich gern beantworte, also los")).toEqual({
      clause: "Gute Frage, die ich gern beantworte,",
      rest: "also los",
    });
  });

  it("waits while the clause is too short", () => {
    expect(takeFirstClause("Ja, also").clause).toBeNull();
  });
});

describe("pcm16ToFloat", () => {
  it("converts little-endian samples and keeps a split byte", () => {
    const { samples, leftover } = pcm16ToFloat(new Uint8Array([0x00, 0x40, 0x00, 0xc0, 0x7f]));
    expect(Array.from(samples)).toEqual([0.5, -0.5]);
    expect(Array.from(leftover)).toEqual([0x7f]);
  });
});

describe("takeCompleteSentences with numbers", () => {
  it("does not split after an ordinal or a date", () => {
    const { sentences, rest } = takeCompleteSentences(
      "Der Termin ist am 19. Dezember um zehn Uhr. Er belegte den 2. Platz in der Liga. Danach ",
    );
    expect(sentences).toEqual(["Der Termin ist am 19. Dezember um zehn Uhr.", "Er belegte den 2. Platz in der Liga."]);
    expect(rest).toBe("Danach ");
  });
});

describe("stripStreamingCodeBlocks", () => {
  it("keeps prose spoken after a completed fenced code block while streaming", () => {
    const text = "Hier ist der Code.\n```html\n<div>Hallo</div>\n```\nIch habe die Seite angepasst.";
    expect(stripStreamingCodeBlocks(text).replace(/\s+/g, " ").trim()).toBe(
      "Hier ist der Code. Ich habe die Seite angepasst.",
    );
  });

  it("holds back an unclosed trailing code fence without losing earlier prose", () => {
    const text = "Erster Teil.\n```js\nconst a = 1;\n```\nZweiter Teil.\n```css\nbody { color: red;";
    expect(stripStreamingCodeBlocks(text).replace(/\s+/g, " ").trim()).toBe(
      "Erster Teil. Zweiter Teil.",
    );
  });

  it("strips partial trailing opening backticks without touching inline code", () => {
    expect(stripStreamingCodeBlocks("Nutze `npm test` jetzt.\n``")).toBe("Nutze `npm test` jetzt.\n");
  });
});
