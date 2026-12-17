import { createHash, randomUUID } from "node:crypto";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { ensureProjectDeliverablesTable, getAlbumPricing, parsePhotoPrice } from "@/lib/deliverables";
import { validOriginalLink } from "@/lib/gallery-photos";
import { renderPhotoPreview } from "@/lib/photo-proofs";
import { albumFolder, bridgeConfigured, getNasProof, listNasPhotos } from "@/lib/synology-bridge";

function fail(error: string, status = 400) {
  return Response.json({ error }, { status });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if ((await getCurrentUser())?.role !== "SUPER_ADMIN") return fail("Administrator required.", 403);
  if (request.headers.get("content-type") !== "application/json") return fail("Expected JSON.");
  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const folder = String(body?.folder ?? "").trim();
  if (!albumFolder(folder)) return fail("Enter just one album folder name, without a link or slashes.");
  if (!bridgeConfigured()) return fail("The Synology connector needs a pairing key on the server.", 503);
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM projects WHERE id = ?").get(id)) return fail("Project not found.", 404);

  let files;
  try {
    files = await listNasPhotos(folder);
  } catch {
    return fail("Could not read this folder. Check the connector, folder name, file permissions and 3,000-photo limit.", 503);
  }
  if (!files.length) return fail("No JPEG, PNG or WebP photos directly inside that folder.");
  const digest = createHash("sha256").update(JSON.stringify(files)).digest("hex");
  if (body.action === "check") {
    try {
      const proof = await getNasProof(files[0].path);
      const sample = await renderPhotoPreview(proof, true, 420);
      return Response.json({ count: files.length, digest, sample: sample.toString("base64") },
        { headers: { "Cache-Control": "no-store" } });
    } catch {
      return fail("Could not preview the first photo. Check that the connector can read it.", 503);
    }
  }

  if (body.action !== "link" || body.digest !== digest) {
    return Response.json({ error: "Folder contents changed. Check the folder again.", rescan: true }, { status: 409 });
  }
  const title = String(body.title ?? "").trim();
  const price = parsePhotoPrice(String(body.price ?? "").trim());
  const url = String(body.url ?? "").trim();
  if (!title || title.length > 120 || !Number.isFinite(price) || price <= 0) return fail("Enter an album name and price.");
  if (!validOriginalLink(url) || url.length > 2048) return fail("Enter the HTTPS sharing link for the original album.");

  try {
    ensureProjectDeliverablesTable();
    if (getAlbumPricing(db, id, title).photoCount) return fail("Choose a new album name to avoid mixing galleries.", 409);
    const insert = db.prepare(
      `INSERT INTO project_deliverables
        (id, project_id, media_type, title, file_path, source_type, album_title, album_section,
         album_download_url, album_price, access_type, price, public_token, created_at, updated_at)
       VALUES (?, ?, 'PHOTO', ?, ?, 'SYNOLOGY', ?, '', ?, ?, 'PAID', 0, ?, ?, ?)`
    );
    const now = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const file of files) {
        insert.run(randomUUID(), id, file.name, file.path, title, url, price, randomUUID(), now, now);
      }
      db.prepare("UPDATE projects SET recent_activity = ?, updated_at = ? WHERE id = ?")
        .run(`Linked ${files.length} Synology photos`, now, id);
      db.exec("COMMIT");
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
    return Response.json({ count: files.length });
  } catch (error) {
    if ((error as { errcode?: number }).errcode === 13) {
      return fail("StudioFlow’s database needs free space before it can save the album list.", 507);
    }
    return fail("Could not save the album list. Check database storage and try again.", 500);
  }
}
