import { bridgeAuthorized, finishBridgeJob, pollBridge } from "@/lib/synology-bridge";

export async function POST(request: Request) {
  if (!bridgeAuthorized(request)) return new Response(null, { status: 401 });
  const id = new URL(request.url).searchParams.get("id");
  if (!id) {
    const job = await pollBridge(request.signal);
    return job ? Response.json(job, { headers: { "Cache-Control": "no-store" } }) : new Response(null, { status: 204 });
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 1024 * 1024) {
      await reader.cancel();
      finishBridgeJob(id, null);
      return new Response(null, { status: 413 });
    }
    chunks.push(value);
  }
  const data = bytes ? Buffer.concat(chunks) : null;
  return new Response(null, { status: finishBridgeJob(id, data) ? 204 : 404 });
}
