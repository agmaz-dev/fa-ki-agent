import { CLIENT_API_LEVEL, type PingResponse } from "@overtchat/shared";
import { APP_VERSION } from "@/lib/version";

export function GET() {
  const body: PingResponse = {
    ok: true,
    name: "overtchat",
    version: APP_VERSION,
    apiLevel: CLIENT_API_LEVEL,
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
