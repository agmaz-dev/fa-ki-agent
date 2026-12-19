// OvertChat Feri: MCP tools can return pictures (generated images, screenshots).

type McpContent = { type?: unknown; data?: unknown; mimeType?: unknown };

function mcpContent(output: unknown): McpContent[] {
  if (!output || typeof output !== "object") return [];
  const content = (output as { content?: unknown }).content;
  return Array.isArray(content) ? (content as McpContent[]) : [];
}

/** Data URLs of all pictures in an MCP tool result. */
export function mcpImages(output: unknown): string[] {
  return mcpContent(output).flatMap((item) =>
    item?.type === "image" &&
    typeof item.data === "string" &&
    typeof item.mimeType === "string" &&
    /^image\/(png|jpeg|webp|gif)$/.test(item.mimeType)
      ? [`data:${item.mimeType};base64,${item.data}`]
      : [],
  );
}

type ToolPartLike = { type?: string; toolName?: string; state?: string; output?: unknown };

/**
 * Pictures that belong in the answer itself: results of finished tools, except the Mac
 * browser tools, whose screenshots are working steps and stay in the activity panel.
 */
export function answerImages(parts: readonly unknown[]): string[] {
  return parts.flatMap((raw) => {
    const part = raw as ToolPartLike;
    const isTool = part?.type === "dynamic-tool" || part?.type?.startsWith("tool-");
    if (!isTool || part.state !== "output-available") return [];
    if ((part.toolName ?? "").startsWith("mcp__Mac__")) return [];
    return mcpImages(part.output);
  });
}

/** Short spoken notice while a tool runs in a live conversation. */
export function toolNotice(toolName: string): string {
  const name = toolName.toLowerCase();
  if (/image|bild|flux|diffusion/.test(name)) return "Moment, ich erstelle das Bild.";
  if (/mail/.test(name)) return "Moment, ich schaue in deine Mails.";
  if (/search|suche|fetch|web|seite/.test(name)) return "Moment, ich schaue kurz nach.";
  return "Moment, ich kümmere mich darum.";
}
