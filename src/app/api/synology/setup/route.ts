import { getCurrentUser } from "@/lib/auth";
import { pairBridge, requestFromNas } from "@/lib/synology-bridge";
import { renderPhotoPreview } from "@/lib/photo-proofs";

export async function POST(request: Request) {
  const fail = (error: string, status: number) => Response.json({ error }, { status });
  if ((await getCurrentUser())?.role !== "SUPER_ADMIN") return fail("Administrator required.", 403);
  if (request.headers.get("content-type") !== "application/json") return fail("Expected JSON.", 400);
  const body = await request.json().catch(() => null);
  if (body?.action === "pair") {
    const code = String(body.fingerprint || "").trim();
    if (!/^[a-f0-9]{64}$/.test(code)) return fail("Check the pairing fingerprint.", 400);
    try {
      if (!pairBridge(code)) return fail("Already paired. Refresh this page.", 409);
      return Response.json({ paired: true });
    } catch {
      return fail("Unable to save pairing. Check server storage and permissions.", 507);
    }
  }
  if (body?.action !== "test") return fail("Unknown action.", 400);
  try {
    const proof = await requestFromNas({ kind: "test" });
    const sample = await renderPhotoPreview(proof, true, 420);
    return Response.json({ sample: sample.toString("base64") }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail("Check the connector and its access to the Connector-Test folder. Allow 30 seconds after pairing.", 503);
  }
}
