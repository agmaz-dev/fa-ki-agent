import { requireFeriAdmin } from "@/lib/feri/auth";
import { huggingFaceToken } from "@/lib/feri/huggingface";

/** OvertChat Feri: Hugging Face model search, signed in with the connector token
 *  so models that need an account show up too. */
export async function GET(req: Request) {
  const guard = await requireFeriAdmin(req);
  if ("error" in guard) return guard.error;
  const token = await huggingFaceToken();
  const url = new URL(req.url);
  // ?repo=owner/name: exact download size of one model (usedStorage), otherwise the search.
  const repo = url.searchParams.get("repo");
  if (repo !== null && !/^[\w.-]+\/[\w.-]+$/.test(repo)) return Response.json({ error: "invalid repo" }, { status: 400 });
  const target = repo
    ? `https://huggingface.co/api/models/${repo}?expand[]=usedStorage`
    : `https://huggingface.co/api/models${url.search}`;
  try {
    const response = await fetch(target, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(15_000),
    });
    return new Response(await response.arrayBuffer(), {
      status: response.status,
      headers: { "Content-Type": response.headers.get("content-type") ?? "application/json" },
    });
  } catch {
    return Response.json({ error: "offline" }, { status: 503 });
  }
}
