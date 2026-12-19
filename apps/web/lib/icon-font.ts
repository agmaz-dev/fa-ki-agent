import path from "node:path";
import sharp from "sharp";

export async function renderBrandIcon(size: number): Promise<Response> {
  const icon = await sharp(path.join(process.cwd(), "public", "faki-icon.png"))
    .resize(size, size)
    .png()
    .toBuffer();
  return new Response(new Uint8Array(icon), { headers: { "Content-Type": "image/png" } });
}
