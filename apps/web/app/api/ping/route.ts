import { CLIENT_API_LEVEL, type PingResponse } from "@fa-ki-agent/shared";
import { APP_VERSION } from "@/lib/version";

export function GET() {
  const body: PingResponse = {
    ok: true,
    name: "fa-ki-agent",
    version: APP_VERSION,
    apiLevel: CLIENT_API_LEVEL,
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
