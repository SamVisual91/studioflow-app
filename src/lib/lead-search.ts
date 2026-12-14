import type { DatabaseSync } from "node:sqlite";

type Platform = "Web" | "Facebook" | "Instagram" | "TikTok";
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

export type WeddingMatch = {
  id: string;
  platform: Exclude<Platform, "Web">;
  url: string;
  posted: string;
  wedding: string;
  location: string;
  miles: number;
  budget: string;
  coverage: string;
  stage: typeof stages[number];
};

export type SearchKind = "wedding" | "business";

export function ensureLeadSearch(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS wedding_sources (
      platform TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1,
      outcome TEXT, attempted TEXT, succeeded TEXT
    );
    INSERT OR IGNORE INTO wedding_sources (platform) VALUES ('Facebook'), ('Instagram'), ('TikTok');
    CREATE TABLE IF NOT EXISTS business_sources (
      platform TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1,
      outcome TEXT, attempted TEXT, succeeded TEXT
    );
    INSERT OR IGNORE INTO business_sources (platform) VALUES ('Facebook'), ('Web');
    CREATE TABLE IF NOT EXISTS business_search_request (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      requested_at TEXT NOT NULL, completed_at TEXT, added INTEGER, outcome TEXT
    );
    CREATE TABLE IF NOT EXISTS business_matches (
      id TEXT PRIMARY KEY, platform TEXT NOT NULL, url TEXT NOT NULL,
      posted TEXT NOT NULL, company TEXT NOT NULL, title TEXT NOT NULL, service TEXT NOT NULL,
      engagement TEXT NOT NULL, location TEXT NOT NULL, miles REAL CHECK(miles BETWEEN 0 AND 100),
      budget TEXT NOT NULL, deadline TEXT NOT NULL, summary TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE,
      stage TEXT NOT NULL DEFAULT 'New', created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS business_matches_stage ON business_matches(stage, posted DESC);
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

// Table identifiers always come from this fixed allowlist.
function prefix(kind: SearchKind) {
  return kind === "business" ? "business" : "wedding";
}

// A single search covers the whole studio. Concurrent clicks share the pending request.
export function requestLeadSearch(db: DatabaseSync, now = new Date(), kind: SearchKind = "wedding") {
  return db.prepare(`INSERT INTO ${prefix(kind)}_search_request (id, requested_at)
    SELECT 1, ? WHERE EXISTS (SELECT 1 FROM ${prefix(kind)}_sources WHERE enabled = 1)
    ON CONFLICT(id) DO UPDATE SET requested_at = excluded.requested_at,
      completed_at = NULL, added = NULL, outcome = NULL
    WHERE completed_at IS NOT NULL`).run(now.toISOString()).changes === 1;
}

export function cancelLeadSearch(db: DatabaseSync, requestedAt: string, kind: SearchKind = "wedding") {
  return db.prepare(`DELETE FROM ${prefix(kind)}_search_request
    WHERE id = 1 AND requested_at = ? AND completed_at IS NULL`).run(requestedAt).changes === 1;
}

export function searchSources(db: DatabaseSync, kind: SearchKind = "wedding") {
  return db.prepare(`SELECT * FROM ${prefix(kind)}_sources ORDER BY platform`).all() as SearchSource[];
}

export function setSourceEnabled(db: DatabaseSync, platform: string, enabled: boolean, kind: SearchKind = "wedding") {
  // Resume with a fresh window so paused days don't flood the inbox.
  db.prepare(`UPDATE ${prefix(kind)}_sources SET enabled = ?, succeeded = NULL, attempted = NULL, outcome = NULL
    WHERE platform = ? AND enabled <> ?`).run(Number(enabled), platform, Number(enabled));
}

export function setMatchStage(db: DatabaseSync, id: string, stage: string, kind: SearchKind = "wedding") {
  if (!stages.some(option => option === stage)) return false;
  return db.prepare(`UPDATE ${prefix(kind)}_matches SET stage = ? WHERE id = ?`).run(stage, id).changes === 1;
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
function readMatch(raw: unknown, sources: SearchSource[], checked: Date) {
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
  return { ...link, posted, wedding, location, miles, budget, coverage, fingerprint, stale: posted < eastern.format(since) };
}

export const services = ["Videography", "Social media editing", "Web design", "SEO"] as const;
const engagements = ["Project", "Freelance", "Contract", "RFP"] as const;

export type BusinessMatch = {
  id: string;
  platform: "Facebook" | "Web";
  url: string;
  posted: string;
  company: string;
  title: string;
  service: typeof services[number];
  engagement: typeof engagements[number];
  location: string;
  miles: number | null;
  budget: string;
  deadline: string;
  summary: string;
  stage: typeof stages[number];
};

function businessLink(raw: string, platform: unknown) {
  if (platform === "Facebook") {
    const post = postLink(raw);
    return post?.platform === "Facebook" ? post : undefined;
  }
  if (platform !== "Web" || !URL.canParse(raw)) return;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) ||
      /(^|\.)(facebook\.com|fb\.com|instagram\.com|tiktok\.com|reddit\.com|localhost|local)$/i.test(url.hostname) ||
      url.pathname === "/" || /^\/search\/?$/i.test(url.pathname)) return;
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.*|gclid|fbclid|msclkid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  url.hash = "";
  return { platform, url: url.href, id: url.href.replace(/\/$/, "") };
}

// Only reviewed client briefs qualify. The browser checks paid intent, availability and geography.
function readBusiness(raw: unknown, sources: SearchSource[], checked: Date) {
  if (!isRecord(raw) || raw.verified !== true || raw.paid !== true) return;
  const link = businessLink(field(raw.url, 1500), raw.platform);
  const source = sources.find(s => s.platform === link?.platform);
  if (!link || !source || !["Checked", "Partial"].includes(source.outcome ?? "")) return;
  const service = services.find(s => s === raw.service);
  const engagement = engagements.find(s => s === raw.engagement);
  const company = field(raw.company, 150);
  const title = field(raw.title, 180);
  const summary = field(raw.summary, 1000);
  const budget = field(raw.budget, 180);
  const posted = field(raw.posted, 10);
  const deadline = field(raw.deadline, 10);
  const location = field(raw.location, 150);
  const miles = raw.miles;
  if (!service || !engagement || !company || !title || !summary || !location) return;
  if (location === "U.S. remote") {
    if (miles !== null) return;
  } else if (!/^.+,\s*(NC|SC|TN|VA|GA)$/i.test(location) || /\bremote\b/i.test(location) ||
             typeof miles !== "number" || !Number.isFinite(miles) || miles < 0 || miles > 100) return;
  const today = eastern.format(checked);
  if (!validDay(posted) || posted > today ||
      (raw.deadline && (!validDay(deadline) || deadline < today)) ||
      (engagement === "RFP" && !deadline)) return;
  const since = source.succeeded ?? new Date(checked.getTime() - (engagement === "RFP" ? 30 : 7) * 86400000).toISOString();
  const fingerprint = [company, service, title].join("|").toLowerCase().replace(/[^\p{L}\p{N}|]/gu, "");
  return { ...link, posted, service, engagement, company, title, summary, location, miles, deadline, budget, fingerprint,
    stale: posted < eastern.format(new Date(since)) };
}

function insertBusiness(db: DatabaseSync, match: NonNullable<ReturnType<typeof readBusiness>>, checkedAt: string) {
  const { id, platform, url, posted, company, title, service, engagement, location, miles, budget, deadline, summary, fingerprint } = match;
  return Number(db.prepare(`INSERT INTO business_matches
    (id, platform, url, posted, company, title, service, engagement, location, miles, budget, deadline, summary, fingerprint, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
    .run(id, platform, url, posted, company, title, service, engagement, location, miles, budget, deadline, summary, fingerprint, checkedAt).changes);
}

export function businessInbox(db: DatabaseSync, filter: unknown, category: unknown, now = new Date()) {
  const stage = stages.find(option => option === filter) ?? "New";
  const service = services.find(option => option === category) ?? "";
  const matches = db.prepare(`SELECT * FROM business_matches WHERE stage = ?
    AND (? = '' OR service = ?) AND (stage <> 'New' OR deadline = '' OR deadline >= ?)
    ORDER BY posted DESC, created_at DESC`).all(stage, service, service, eastern.format(now)) as BusinessMatch[];
  const request = db.prepare("SELECT * FROM business_search_request WHERE id = 1").get() as SearchRequest | undefined;
  return { stage, matches, service, sources: searchSources(db, "business"), request };
}

// Import the first reviewed report only on a fresh inbox, with its original timestamp.
// Keep this separate from browser submissions, which always use the server clock.
export function importBusinessLaunch(db: DatabaseSync, report: { checkedAt: string }, now = new Date()) {
  const checked = new Date(report.checkedAt);
  if (!Number.isFinite(checked.getTime()) || now < checked || now.getTime() - checked.getTime() > 7 * 86400000) return;
  if (searchSources(db, "business").some(s => s.attempted || !s.enabled) ||
      db.prepare("SELECT 1 FROM business_matches LIMIT 1").get()) return;
  return syncLeadSearch(db, JSON.stringify(report), checked, "business");
}

export function syncLeadSearch(db: DatabaseSync, input: string, now = new Date(), kind: SearchKind = "wedding") {
  if (input.length > 100000) return null;
  let batch: unknown;
  try { batch = JSON.parse(input); } catch { return null; }
  if (!isRecord(batch) || !isRecord(batch.sources) || !Array.isArray(batch.matches) || batch.matches.length > 50) return null;
  const started = field(batch.checkedAt, 35);
  const checked = new Date(started);
  if (!validDay(started.slice(0, 10)) || started[10] !== "T" || !/(?:Z|[+-]\d\d:\d\d)$/.test(started) || !Number.isFinite(checked.getTime()) ||
      checked > now || now.getTime() - checked.getTime() > 86400000) return null;
  const checkedAt = checked.toISOString();
  const sources = searchSources(db, kind).filter(source => source.enabled);
  if (!sources.length || Object.keys(batch.sources).length !== sources.length) return null;
  for (const source of sources) {
    const status = batch.sources[source.platform];
    const outcome = outcomes.find(option => option === status);
    if (!outcome || (source.attempted && checkedAt < source.attempted)) return null;
    source.outcome = outcome;
  }
  const parse = kind === "business" ? readBusiness : readMatch;
  const matches = batch.matches.map(raw => parse(raw, sources, checked));
  // Retries may contain duplicates from a search window that just closed.
  const existing = db.prepare(`SELECT 1 FROM ${prefix(kind)}_matches WHERE id = ? OR fingerprint = ?`);
  if (matches.some(m => !m || (m.stale && !existing.get(m.id, m.fingerprint)))) return null;

  let added = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    const insert = db.prepare(`INSERT INTO wedding_matches
      (id, platform, url, posted, wedding, location, miles, budget, coverage, fingerprint, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
    for (const match of matches) {
      if (!match) continue;
      if ("company" in match) {
        added += insertBusiness(db, match, checkedAt);
        continue;
      }
      const { id, platform, url, posted, wedding, location, miles, budget, coverage, fingerprint } = match;
      added += Number(insert.run(id, platform, url, posted, wedding, location, miles, budget, coverage, fingerprint, checkedAt).changes);
    }
    const update = db.prepare(`UPDATE ${prefix(kind)}_sources SET outcome = ?, attempted = ?,
      succeeded = CASE WHEN ? = 'Checked' THEN ? ELSE succeeded END WHERE platform = ? AND enabled = 1`);
    for (const source of sources) update.run(source.outcome, checkedAt, source.outcome, checkedAt, source.platform);
    // A report for a search that started before the click cannot fulfill the request.
    const outcome = sources.every(s => s.outcome === "Checked") ? "complete"
      : sources.some(s => s.outcome === "Checked" || s.outcome === "Partial") ? "partial" : "unavailable";
    db.prepare(`UPDATE ${prefix(kind)}_search_request SET completed_at = ?, added = ?, outcome = ?
      WHERE id = 1 AND completed_at IS NULL AND requested_at <= ?`).run(now.toISOString(), added, outcome, checkedAt);
    db.exec("COMMIT");
    return added;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
