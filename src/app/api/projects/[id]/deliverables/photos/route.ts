import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { encodeProof, renderPhotoPreview } from "@/lib/photo-proofs";
import { isGalleryFile, validOriginalLink } from "@/lib/gallery-photos";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  ensureProjectDeliverablesTable,
  getPhotoUploadPricing,
  isUploadedPhotoPath,
  setAlbumPrice,
} from "@/lib/deliverables";
import { getStorageRoot, resolveUploadStoragePath } from "@/lib/storage";
import { getNasProof, livePrefix } from "@/lib/synology-bridge";

function getString(formData: FormData, key: string) {
  return String(formData.get(key) || "").trim();
}

function getUploadFiles(formData: FormData, key: string) {
  return formData.getAll(key).filter((value): value is File => value instanceof File && value.size > 0);
}

function createRecentActivity(label: string, timestamp: string) {
  return `${label} on ${new Date(timestamp).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })}`;
}

function updateProjectRecentActivity(
  db: ReturnType<typeof getDb>,
  projectId: string,
  recentActivity: string,
  timestamp: string
) {
  db.prepare("UPDATE projects SET recent_activity = ?, updated_at = ? WHERE id = ?").run(
    recentActivity,
    timestamp,
    projectId
  );
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const params = new URL(request.url).searchParams;
  const missing = () => new NextResponse(null, { status: 404 });
  const photo = getDb().prepare(
    `SELECT d.title, d.file_path, d.source_type, d.access_type, d.purchased_at, p.public_portal_token
       FROM project_deliverables d JOIN projects p ON p.id = d.project_id
      WHERE d.id = ? AND d.project_id = ? AND d.media_type = 'PHOTO'`
  ).get(params.get("preview"), id);
  if (!photo) return missing();
  if ((!photo.public_portal_token || photo.public_portal_token !== params.get("portal")) && !(await getCurrentUser())) {
    return missing();
  }
  const path = String(photo.file_path);
  const live = photo.source_type === "SYNOLOGY" && path.startsWith(livePrefix);
  if (!live && !isGalleryFile(path) && !isUploadedPhotoPath(path)) return missing();
  if (params.has("original") && photo.source_type === "SYNOLOGY") return missing();

  try {
    const locked = photo.access_type === "PAID" && !photo.purchased_at;
    const diskPath = live ? "" : isGalleryFile(path) ? join(getStorageRoot(), path) : resolveUploadStoragePath(path);
    if (params.has("original")) {
      if (locked || photo.source_type === "SYNOLOGY") return missing();
      const filename = String(photo.title).replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 90) || "photo";
      const ext = path.split(".").pop()?.toLowerCase() || "jpg";
      if (!/^[a-z0-9]+$/.test(ext)) return missing();
      return new NextResponse(new Uint8Array(await readFile(diskPath)), {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename="${filename}.${ext}"`,
          "Cache-Control": "private, no-store",
        },
      });
    }
    const preview = await renderPhotoPreview(live ? await getNasProof(path) : diskPath, locked, params.has("large") ? 1280 : 640);
    return new NextResponse(new Uint8Array(preview), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=300", "X-Robots-Tag": "noindex" },
    });
  } catch {
    if (live) return new NextResponse(null, { status: 503, headers: { "Cache-Control": "no-store" } });
    return missing();
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: routeProjectId } = await context.params;
    if (Number(request.headers.get("content-length")) > 65 * 1024 * 1024) {
      return NextResponse.json({ error: "Choose files up to 64 MB or use Synology previews." }, { status: 413 });
    }
    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ error: "The upload was interrupted. Retry this photo or use Synology previews." }, { status: 400 });
    }
    const projectId = getString(formData, "projectId");

    if (!routeProjectId || !projectId || routeProjectId !== projectId) {
      return NextResponse.json({ error: "Invalid project." }, { status: 400 });
    }

    const proofOnly = getString(formData, "delivery") === "SYNOLOGY";
    const offset = Number(getString(formData, "offset")) || 0;
    const uploadId = getString(formData, "uploadId");
    const rawTitle = getString(formData, "title");
    const caption = getString(formData, "caption");
    const files = getUploadFiles(formData, "file");
    const albumTitle = getString(formData, "albumTitle");
    const albumSection = getString(formData, "albumSection");
    const albumDownloadUrl = getString(formData, "albumDownloadUrl");
    const accessType = getString(formData, "accessType").toUpperCase() === "PAID" ? "PAID" : "FREE";

    if (files.length === 0) {
      return NextResponse.json({ error: "Choose at least one photo." }, { status: 400 });
    }

    if (proofOnly && (files.length !== 1 || !validOriginalLink(albumDownloadUrl))) {
      return NextResponse.json({ error: "Use an HTTPS share link for the original album on Synology." }, { status: 400 });
    }
    if (uploadId && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(uploadId)) {
      return NextResponse.json({ error: "Invalid upload reference." }, { status: 400 });
    }

    if (albumDownloadUrl) {
      try {
        const parsedUrl = new URL(albumDownloadUrl);
        if (!["http:", "https:"].includes(parsedUrl.protocol)) {
          return NextResponse.json({ error: "Use a valid download link." }, { status: 400 });
        }
      } catch {
        return NextResponse.json({ error: "Use a valid download link." }, { status: 400 });
      }
    }

    const db = getDb();
    ensureProjectDeliverablesTable();
    const project = db
      .prepare("SELECT id, client FROM projects WHERE id = ? LIMIT 1")
      .get(projectId) as { id: string; client?: string } | undefined;

    if (!project) {
      return NextResponse.json({ error: "Project not found." }, { status: 404 });
    }

    const pricing = getPhotoUploadPricing(db, projectId, albumTitle, accessType, formData);
    if (!pricing) {
      return NextResponse.json({ error: "Enter a valid price per photo, for the whole album, or both." }, { status: 400 });
    }

    if (proofOnly && pricing.photoPrice > 0) {
      return NextResponse.json({ error: "Choose StudioFlow to sell individual photos. Synology previews are for whole albums only." }, { status: 400 });
    }
    if (uploadId && db.prepare("SELECT id FROM project_deliverables WHERE id = ? AND project_id = ?").get(uploadId, projectId)) {
      return NextResponse.json({ ok: true, uploaded: 1 });
    }

    const title = rawTitle || `${project.client || "Client"} Photo Deliverable`;
    const timestamp = new Date().toISOString();
    const insertDeliverable = db.prepare(
      "INSERT INTO project_deliverables (id, project_id, media_type, title, caption, file_path, source_type, thumbnail_path, album_title, album_section, album_download_url, access_type, price, public_token, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );

    const dir = join(getStorageRoot(), "gallery-photos");
    await mkdir(dir, { recursive: true });
    const saved: string[] = [];
    let storedBytes = 0;
    try {
      const rows = [];
      for (const [index, file] of files.entries()) {
        if (file.size > (proofOnly ? 4 : 64) * 1024 * 1024) {
          return NextResponse.json({ error: "This file exceeds the upload limit. Try a smaller JPEG." }, { status: 413 });
        }
        const input = Buffer.from(await file.arrayBuffer());
        const format = await sharp(input).metadata().then(m => m.format).catch(() => "");
        if (!["jpeg", "png", "webp", "avif", "gif"].includes(format || "")) {
          return NextResponse.json({ error: "Export this photo as JPEG, PNG or WebP and try again." }, { status: 400 });
        }
        const data = proofOnly ? await encodeProof(input).catch(() => null) : input;
        if (!data) return NextResponse.json({ error: "Could not process this preview. Try a JPEG export." }, { status: 400 });
        const name = `${randomUUID()}.${proofOnly ? "webp" : format === "jpeg" ? "jpg" : format}`;
        const path = `gallery-photos/${name}`;
        const diskPath = join(dir, name);
        await writeFile(diskPath, data, { flag: "wx" });
        saved.push(diskPath);
        storedBytes += data.length;
        const fileLabel = file.name.replace(/\.[^.]+$/, "").slice(0, 100);
        rows.push([
          (index === 0 && uploadId) || randomUUID(), projectId, "PHOTO",
          `${title} ${offset + index + 1} · ${fileLabel}`, caption,
          path, proofOnly ? "SYNOLOGY" : "UPLOAD", "",
          albumTitle || "Final Gallery", albumSection, albumDownloadUrl, accessType,
          pricing.photoPrice, randomUUID(), timestamp, timestamp,
        ]);
      }
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const row of rows) insertDeliverable.run(...row);
        setAlbumPrice(db, projectId, albumTitle, pricing.albumPrice);
        db.exec("COMMIT");
        saved.length = 0;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    } finally {
      await Promise.all(saved.map(path => unlink(path).catch(() => undefined)));
    }
    updateProjectRecentActivity(
      db,
      projectId,
      createRecentActivity(`${files.length} photo deliverables uploaded`, timestamp),
      timestamp
    );

    return NextResponse.json({ ok: true, uploaded: files.length, storedBytes });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    console.error("Photo upload failed", code || "processing error");
    return NextResponse.json(
      { error: code === "ENOSPC" ? "Website storage is full." : "Could not save this photo. Retry or check website storage." },
      { status: 500 }
    );
  }
}
