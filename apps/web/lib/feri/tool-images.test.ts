import { describe, expect, it } from "vitest";
import { answerImages, mcpImages, toolNotice } from "./tool-images";

const picture = { content: [{ type: "image", data: "QUJD", mimeType: "image/webp" }, { type: "text", text: "seed" }] };

describe("answerImages", () => {
  it("shows generated pictures of finished tools in the answer", () => {
    expect(
      answerImages([
        { type: "dynamic-tool", toolName: "mcp__Hugging_Face__gr1_z_image_turbo_generate", state: "output-available", output: picture },
      ]),
    ).toEqual(["data:image/webp;base64,QUJD"]);
  });

  it("keeps Mac browser screenshots and running tools out of the answer", () => {
    expect(
      answerImages([
        { type: "dynamic-tool", toolName: "mcp__Mac__seite_ansehen", state: "output-available", output: picture },
        { type: "dynamic-tool", toolName: "mcp__Hugging_Face__x", state: "input-available", output: picture },
        { type: "text", text: "Hallo" },
      ]),
    ).toEqual([]);
  });

  it("ignores unknown picture formats", () => {
    expect(mcpImages({ content: [{ type: "image", data: "x", mimeType: "image/svg+xml" }] })).toEqual([]);
  });
});

describe("toolNotice", () => {
  it("names what is happening", () => {
    expect(toolNotice("mcp__Hugging_Face__gr1_z_image_turbo_generate")).toBe("Moment, ich erstelle das Bild.");
    expect(toolNotice("mcp__Mac__mails_suchen")).toBe("Moment, ich schaue in deine Mails.");
    expect(toolNotice("web_search")).toBe("Moment, ich schaue kurz nach.");
    expect(toolNotice("mcp__GitHub__create_issue")).toBe("Moment, ich kümmere mich darum.");
  });
});
