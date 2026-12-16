import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { getDb } from "@/lib/db";
import { createLedgerTransaction } from "@/lib/ledger";

export type ProjectDeliverable = {
  id: string;
  project_id: string;
  media_type: "VIDEO" | "PHOTO";
  title: string;
  caption: string | null;
  file_path: string;
  source_type: "UPLOAD" | "SYNOLOGY" | null;
  thumbnail_path: string | null;
  album_cover_image: string | null;
  album_title: string | null;
  album_section: string | null;
  album_download_url: string | null;
  album_price: number | null;
  access_type: "FREE" | "PAID" | null;
  price: number | null;
  public_token: string | null;
  stripe_checkout_session_id: string | null;
  purchased_at: string | null;
  buyer_email: string | null;
  created_at: string;
  updated_at: string;
};

export function ensureProjectDeliverablesTable() {
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_deliverables (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      media_type TEXT NOT NULL,
      title TEXT NOT NULL,
      caption TEXT,
      file_path TEXT NOT NULL,
      source_type TEXT,
      thumbnail_path TEXT,
      album_cover_image TEXT,
      album_title TEXT,
      album_section TEXT,
      album_download_url TEXT,
      album_price REAL,
      access_type TEXT,
      price REAL,
      public_token TEXT,
      stripe_checkout_session_id TEXT,
      purchased_at TEXT,
      buyer_email TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS photo_album_checkouts (
      session_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      album_title TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      photo_ids TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'album',
      paid_at TEXT
    );
  `);

  if (!db.prepare("SELECT 1 FROM pragma_table_info('photo_album_checkouts') WHERE name = 'scope'").get()) {
    db.exec("ALTER TABLE photo_album_checkouts ADD COLUMN scope TEXT NOT NULL DEFAULT 'album'");
  }

  try {
    db.exec("ALTER TABLE project_deliverables ADD COLUMN source_type TEXT;");
  } catch {
    // Column already exists.
  }

  try {
    db.exec("ALTER TABLE project_deliverables ADD COLUMN thumbnail_path TEXT;");
  } catch {
    // Column already exists.
  }

  for (const column of [
    "album_title",
    "album_section",
    "album_download_url",
    "album_price",
    "album_cover_image",
    "access_type",
    "price",
    "public_token",
    "stripe_checkout_session_id",
    "purchased_at",
    "buyer_email",
  ]) {
    try {
      db.exec(
        `ALTER TABLE project_deliverables ADD COLUMN ${column} ${
          column === "price" || column === "album_price" ? "REAL" : "TEXT"
        };`
      );
    } catch {
      // Column already exists.
    }
  }

  for (const column of [
    "deliverables_gallery_title",
    "deliverables_gallery_intro",
    "deliverables_gallery_cover",
    "client_portal_title",
    "client_portal_intro",
    "client_portal_cover",
  ]) {
    try {
      db.exec(`ALTER TABLE projects ADD COLUMN ${column} TEXT;`);
    } catch {
      // Column already exists.
    }
  }
}

export function isUploadedPhotoPath(path: string) {
  return /^\/(?:api\/)?uploads\/project-deliverables\/photo\/[^/\\]+$/.test(path);
}

export function parsePhotoPrice(raw: string) {
  if (!raw) return 0;
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(raw)) return NaN;
  const price = Number(raw);
  return price <= 999999.99 ? price : NaN;
}

export function getAlbumPricing(db: ReturnType<typeof getDb>, projectId: string, title: string) {
  return db.prepare(
    `SELECT COALESCE(MAX(album_price), 0) AS price,
            COUNT(*) AS photoCount,
            COUNT(*) FILTER (WHERE access_type = 'PAID' AND COALESCE(price, 0) = 0
                             AND COALESCE(purchased_at, '') = '') AS albumOnlyCount
       FROM project_deliverables
      WHERE project_id = ? AND media_type = 'PHOTO'
        AND COALESCE(NULLIF(album_title, ''), 'Final Gallery') = ?`
  ).get(projectId, title || "Final Gallery") as { price: number; photoCount: number; albumOnlyCount: number };
}

export function getPhotoUploadPricing(
  db: ReturnType<typeof getDb>, projectId: string, title: string, accessType: string, formData: FormData
) {
  const existing = getAlbumPricing(db, projectId, title);
  if (accessType !== "PAID") return { photoPrice: 0, albumPrice: existing.price };
  const photoPrice = parsePhotoPrice(String(formData.get("price") || "").trim());
  const albumPrice = parsePhotoPrice(String(formData.get("albumPrice") || "").trim());
  if (!Number.isFinite(photoPrice) || !Number.isFinite(albumPrice)) return null;
  if (!photoPrice && !albumPrice && !existing.price) return null;
  return { photoPrice, albumPrice: albumPrice || existing.price };
}

// Album settings live on every photo so deleting one photo never removes the offer.
export function setAlbumPrice(db: ReturnType<typeof getDb>, projectId: string, title: string, price: number) {
  db.prepare(
    `UPDATE project_deliverables SET album_price = ?
      WHERE project_id = ? AND media_type = 'PHOTO'
        AND COALESCE(NULLIF(album_title, ''), 'Final Gallery') = ?
        AND COALESCE(album_price, 0) != ?`
  ).run(price, projectId, title || "Final Gallery", price);
}

export function markPhotoDeliverablePaid(input: {
  projectId: string;
  photoToken: string;
  sessionId?: string;
  buyerEmail?: string;
  paidAt?: string;
}) {
  ensureProjectDeliverablesTable();
  const db = getDb();
  const deliverable = db
    .prepare(
      "SELECT * FROM project_deliverables WHERE project_id = ? AND public_token = ? AND media_type = 'PHOTO' LIMIT 1"
    )
    .get(input.projectId, input.photoToken) as ProjectDeliverable | undefined;

  if (!deliverable) {
    return null;
  }

  const project = db
    .prepare("SELECT id, client FROM projects WHERE id = ? LIMIT 1")
    .get(deliverable.project_id) as { id: string; client: string } | undefined;
  const timestamp = input.paidAt || new Date().toISOString();
  const sessionId = input.sessionId || deliverable.stripe_checkout_session_id || "";
  const buyerEmail = input.buyerEmail || deliverable.buyer_email || "";
  const alreadyPaid = Boolean(String(deliverable.purchased_at || "").trim());

  if (alreadyPaid) {
    const nextSessionId = String(deliverable.stripe_checkout_session_id || "").trim() || sessionId;
    const nextBuyerEmail = String(deliverable.buyer_email || "").trim() || buyerEmail;

    if (
      nextSessionId !== String(deliverable.stripe_checkout_session_id || "") ||
      nextBuyerEmail !== String(deliverable.buyer_email || "")
    ) {
      db.prepare(
        "UPDATE project_deliverables SET stripe_checkout_session_id = ?, buyer_email = ?, updated_at = ? WHERE id = ?"
      ).run(nextSessionId, nextBuyerEmail, timestamp, deliverable.id);
    }

    return {
      ...deliverable,
      stripe_checkout_session_id: nextSessionId || null,
      buyer_email: nextBuyerEmail || null,
    };
  }

  db.prepare(
    "UPDATE project_deliverables SET purchased_at = ?, buyer_email = ?, stripe_checkout_session_id = ?, updated_at = ? WHERE id = ?"
  ).run(timestamp, buyerEmail, sessionId, timestamp, deliverable.id);

  recordPhotoPayment({
    db, project, timestamp, buyerEmail, projectId: deliverable.project_id,
    title: deliverable.title, price: Number(deliverable.price || 0),
    sourceId: sessionId || deliverable.id, isAlbum: false,
  });

  return {
    ...deliverable,
    purchased_at: timestamp,
    buyer_email: buyerEmail || null,
    stripe_checkout_session_id: sessionId || null,
  };
}

export function markPhotoAlbumPaid(session: Stripe.Checkout.Session) {
  const projectId = session.metadata?.projectId;
  if (!projectId || session.metadata?.productType !== "photo-album" ||
      session.mode !== "payment" || session.payment_status !== "paid" || session.currency !== "usd") {
    return false;
  }

  ensureProjectDeliverablesTable();
  const db = getDb();
  const checkout = db.prepare(
    "SELECT * FROM photo_album_checkouts WHERE session_id = ? AND project_id = ?"
  ).get(session.id, projectId) as {
    album_title: string; amount_cents: number; photo_ids: string; paid_at: string | null; scope: string;
  } | undefined;
  if (!checkout || checkout.amount_cents !== session.amount_total ||
      checkout.scope !== (session.metadata.scope || "album")) return false;
  if (checkout.paid_at) return true;

  const project = db.prepare("SELECT id, client FROM projects WHERE id = ?").get(projectId) as
    { id: string; client: string } | undefined;
  const timestamp = new Date().toISOString();
  const buyerEmail = session.customer_details?.email || session.customer_email || "";
  db.exec("BEGIN IMMEDIATE");
  try {
    // The portal return and the webhook can arrive in either order.
    const result = db.prepare(
      "UPDATE photo_album_checkouts SET paid_at = ? WHERE session_id = ? AND paid_at IS NULL"
    ).run(timestamp, session.id);
    if (result.changes) {
      db.prepare(
        `UPDATE project_deliverables
            SET purchased_at = ?, buyer_email = ?, stripe_checkout_session_id = ?, updated_at = ?
          WHERE project_id = ? AND media_type = 'PHOTO' AND access_type = 'PAID'
            AND COALESCE(purchased_at, '') = '' AND id IN (SELECT value FROM json_each(?))`
      ).run(timestamp, buyerEmail, session.id, timestamp, projectId, checkout.photo_ids);
      recordPhotoPayment({
        db, project, timestamp, buyerEmail, projectId, title: checkout.album_title,
        price: checkout.amount_cents / 100, sourceId: session.id, isAlbum: checkout.scope === "album",
      });
    }
    db.exec("COMMIT");
    return true;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function recordPhotoPayment({
  db, project, timestamp, buyerEmail, projectId, title, price, sourceId, isAlbum,
}: {
  db: ReturnType<typeof getDb>;
  project: { id: string; client: string } | undefined;
  timestamp: string;
  buyerEmail: string;
  projectId: string;
  title: string;
  price: number;
  sourceId: string;
  isAlbum: boolean;
}) {
  const label = isAlbum ? "Album purchase" : "Photo purchase";
  if (project?.id) {
    db.prepare("UPDATE projects SET recent_activity = ?, updated_at = ? WHERE id = ?").run(
      `${label} received on ${new Date(timestamp).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })}`,
      timestamp,
      project.id
    );
    db.prepare(
      "INSERT INTO messages (id, sender, client_name, project_id, direction, channel, time, subject, preview, unread, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      randomUUID(),
      buyerEmail || project.client,
      project.client,
      project.id,
      "INBOUND",
      label,
      timestamp,
      title,
      `Client purchased ${title} for $${price.toFixed(2)}.`,
      1,
      timestamp,
      timestamp
    );
  }

  createLedgerTransaction({
    transactionDate: timestamp,
    direction: "INCOME",
    category: "OTHER_INCOME",
    amount: price,
    description: `${isAlbum ? "Photo album" : "Photo deliverable"} purchase: ${title}`,
    paymentMethod: "Stripe",
    counterparty: buyerEmail || project?.client || "",
    projectId,
    sourceType: isAlbum ? "PHOTO_ALBUM_PAYMENT" : "PHOTO_DELIVERABLE_PAYMENT",
    sourceId,
    taxCategory: "Gross receipts",
  });
}
