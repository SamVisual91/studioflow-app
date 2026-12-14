import type { DatabaseSync } from "node:sqlite";

type Platform = "Facebook" | "Instagram" | "TikTok";
export const stages = ["New", "Saved", "Contacted", "Dismissed"] as const;
const outcomes = ["Checked", "Partial", "Sign-in required", "Unavailable"] as const;

export type SearchSource = {
  platform: Platform;
  enabled: number;
  outcome: typeof outcomes[number] | null;
  attempted: string | null;
  succeeded: string | null;
};

type SearchRequest = {
  requested_at: string;
  completed_at: string | null;
  added: number | null;
  outcome: "complete" | "partial" | "unavailable" | null;
};

type WeddingMatch = {
  id: string;
  platform: Platform;
  url: string;
  posted: string;
  wedding: string;
  location: string;
  miles: number;
  budget: string;
  coverage: string;
  stage: typeof stages[number];
};

export function ensureWeddingSearch(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS wedding_sources (
      platform TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1,
      outcome TEXT, attempted TEXT, succeeded TEXT
    );
    INSERT OR IGNORE INTO wedding_sources (platform) VALUES ('Facebook'), ('Instagram'), ('TikTok');
    CREATE TABLE IF NOT EXISTS wedding_matches (
      id TEXT PRIMARY KEY, platform TEXT NOT NULL, url TEXT NOT NULL,
      posted TEXT NOT NULL, wedding TEXT NOT NULL, location TEXT NOT NULL,
      miles REAL NOT NULL CHECK (miles BETWEEN 0 AND 100), budget TEXT NOT NULL,
      coverage TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE,
      stage TEXT NOT NULL DEFAULT 'New', created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS wedding_matches_stage ON wedding_matches(stage, posted DESC);
    CREATE TABLE IF NOT EXISTS wedding_search_request (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      requested_at TEXT NOT NULL, completed_at TEXT, added INTEGER, outcome TEXT
    );
  `);
}

// A single search covers the whole studio. Concurrent clicks share the pending request.
export function requestWeddingSearch(db: DatabaseSync, now = new Date()) {
  return db.prepare(`INSERT INTO wedding_search_request (id, requested_at)
    SELECT 1, ? WHERE EXISTS (SELECT 1 FROM wedding_sources WHERE enabled = 1)
    ON CONFLICT(id) DO UPDATE SET requested_at = excluded.requested_at,
      completed_at = NULL, added = NULL, outcome = NULL
    WHERE completed_at IS NOT NULL`).run(now.toISOString()).changes === 1;
}

export function cancelWeddingSearch(db: DatabaseSync, requestedAt: string) {
  return db.prepare(`DELETE FROM wedding_search_request
    WHERE id = 1 AND requested_at = ? AND completed_at IS NULL`).run(requestedAt).changes === 1;
}

export function searchSources(db: DatabaseSync) {
  return db.prepare("SELECT * FROM wedding_sources ORDER BY platform").all() as SearchSource[];
}

export function setSourceEnabled(db: DatabaseSync, platform: string, enabled: boolean) {
  // Resume with a fresh window so paused days don't flood the inbox.
  db.prepare(`UPDATE wedding_sources SET enabled = ?, succeeded = NULL, attempted = NULL, outcome = NULL
    WHERE platform = ? AND enabled <> ?`).run(Number(enabled), platform, Number(enabled));
}

export function setMatchStage(db: DatabaseSync, id: string, stage: string) {
  if (!stages.some(option => option === stage)) return false;
  return db.prepare("UPDATE wedding_matches SET stage = ? WHERE id = ?").run(stage, id).changes === 1;
}

const eastern = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});

export function weddingInbox(db: DatabaseSync, filter: unknown, now = new Date()) {
  const stage = stages.find(option => option === filter) ?? "New";
  // A month- or year-only request remains active through that period.
  const matches = db.prepare(`SELECT * FROM wedding_matches WHERE stage = ?
    AND (stage <> 'New' OR wedding >= substr(?, 1, length(wedding)))
    ORDER BY posted DESC, created_at DESC`).all(stage, eastern.format(now)) as WeddingMatch[];
  const request = db.prepare("SELECT * FROM wedding_search_request WHERE id = 1").get() as SearchRequest | undefined;
  return { stage, matches, sources: searchSources(db), request };
}

function postLink(raw: string) {
  if (!URL.canParse(raw)) return;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return;
  const host = url.hostname.replace(/^(?:www|m)\./, "");
  const path = url.pathname.replace(/\/$/, "");
  if (host === "facebook.com") {
    const group = path.match(/^\/groups\/([\w.-]+)\/(?:posts|permalink)\/(\d+)$/);
    const post = path.match(/^\/[\w.-]+\/posts\/([\w-]+)$/);
    if (group || post) {
      return { platform: "Facebook" as const, id: "fb-" + (group?.[2] ?? post?.[1]), url: "https://www.facebook.com" + path + "/" };
    }
  }
  if (host === "instagram.com") {
    const post = path.match(/^\/(?:[\w.]+\/)?(p|reel|tv)\/([\w-]+)$/);
    if (post) return { platform: "Instagram" as const, id: "ig-" + post[2], url: "https://www.instagram.com/" + post[1] + "/" + post[2] + "/" };
  }
  if (host === "tiktok.com") {
    const post = path.match(/^\/@[\w.]+\/(?:video|photo)\/(\d+)$/);
    if (post) return { platform: "TikTok" as const, id: "tt-" + post[1], url: "https://www.tiktok.com" + path };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function field(value: unknown, max: number) {
  return typeof value === "string" && value.length <= max ? value.trim() : "";
}

function validDay(value: string) {
  const date = new Date(value + "T00:00:00Z");
  return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

// Accept only reviewed original posts. The signed-in search verifies intent, location and cross-posts.
function readMatch(db: DatabaseSync, raw: unknown, sources: SearchSource[], checked: Date) {
  if (!isRecord(raw) || raw.verified !== true) return;
  const link = postLink(field(raw.url, 600));
  const source = sources.find(s => s.platform === link?.platform);
  if (!link || !source || !["Checked", "Partial"].includes(source.outcome ?? "")) return;
  const posted = field(raw.posted, 10);
  const wedding = field(raw.wedding, 10);
  const location = field(raw.location, 150);
  const miles = raw.miles;
  const coverage = field(raw.coverage, 900);
  const budget = field(raw.budget, 150);
  const today = eastern.format(checked);
  const since = source.succeeded ? new Date(source.succeeded) : new Date(checked.getTime() - 86400000);
  if (!validDay(posted) || posted > today) return;
  const firstDay = wedding.length === 4 ? wedding + "-01-01" : wedding.length === 7 ? wedding + "-01" : wedding;
  if (!validDay(firstDay) || wedding < today.slice(0, wedding.length)) return;
  if (!location || !coverage || typeof miles !== "number" || !Number.isFinite(miles) || miles < 0 || miles > 100) return;
  const fingerprint = [location, wedding, coverage].join("|").toLowerCase().replace(/[^\p{L}\p{N}|]/gu, "");
  // A retry can include posts from the window closed by the original save.
  if (posted < eastern.format(since) &&
    !db.prepare("SELECT 1 FROM wedding_matches WHERE id = ? OR fingerprint = ?").get(link.id, fingerprint)) return;
  return { ...link, posted, wedding, location, miles, budget, coverage, fingerprint };
}

export function syncWeddingSearch(db: DatabaseSync, input: string, now = new Date()) {
  if (input.length > 100000) return null;
  let batch: unknown;
  try { batch = JSON.parse(input); } catch { return null; }
  if (!isRecord(batch) || !isRecord(batch.sources) || !Array.isArray(batch.matches) || batch.matches.length > 50) return null;
  const started = field(batch.checkedAt, 35);
  const checked = new Date(started);
  if (!validDay(started.slice(0, 10)) || started[10] !== "T" || !/(?:Z|[+-]\d\d:\d\d)$/.test(started) || !Number.isFinite(checked.getTime()) ||
      checked > now || now.getTime() - checked.getTime() > 86400000) return null;
  const checkedAt = checked.toISOString();
  const sources = searchSources(db).filter(source => source.enabled);
  if (!sources.length || Object.keys(batch.sources).length !== sources.length) return null;
  for (const source of sources) {
    const status = batch.sources[source.platform];
    const outcome = outcomes.find(option => option === status);
    if (!outcome || (source.attempted && checkedAt < source.attempted)) return null;
    source.outcome = outcome;
  }
  const matches = batch.matches.map(match => readMatch(db, match, sources, checked));
  if (matches.some(match => !match)) return null;

  let added = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    const insert = db.prepare(`INSERT INTO wedding_matches
      (id, platform, url, posted, wedding, location, miles, budget, coverage, fingerprint, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
    for (const match of matches) {
      if (!match) continue;
      const { id, platform, url, posted, wedding, location, miles, budget, coverage, fingerprint } = match;
      added += Number(insert.run(id, platform, url, posted, wedding, location, miles, budget, coverage, fingerprint, checkedAt).changes);
    }
    const update = db.prepare(`UPDATE wedding_sources SET outcome = ?, attempted = ?,
      succeeded = CASE WHEN ? = 'Checked' THEN ? ELSE succeeded END WHERE platform = ? AND enabled = 1`);
    for (const source of sources) update.run(source.outcome, checkedAt, source.outcome, checkedAt, source.platform);
    // A report for a search that started before the click cannot fulfill the request.
    const outcome = sources.every(s => s.outcome === "Checked") ? "complete"
      : sources.some(s => s.outcome === "Checked" || s.outcome === "Partial") ? "partial" : "unavailable";
    db.prepare(`UPDATE wedding_search_request SET completed_at = ?, added = ?, outcome = ?
      WHERE id = 1 AND completed_at IS NULL AND requested_at <= ?`).run(now.toISOString(), added, outcome, checkedAt);
    db.exec("COMMIT");
    return added;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
