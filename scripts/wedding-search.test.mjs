import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { byLatestEvent, formatLeadDate, formatNotificationTime } from "../src/lib/formatters.ts";
import {
  cancelWeddingSearch, requestWeddingSearch,
  ensureWeddingSearch, searchSources, setMatchStage, setSourceEnabled, syncWeddingSearch, weddingInbox,
} from "../src/lib/wedding-search.ts";

const now = new Date("2026-12-14T14:00:00Z");
const post = {
  url: "https://www.facebook.com/groups/123/posts/456/?tracking=1",
  verified: true, posted: "2026-12-13", wedding: "2027-10", location: "Shelby, NC",
  miles: 27, budget: "$3000", coverage: "Seeking wedding photo and video coverage.",
};
const statuses = { Facebook: "Checked", Instagram: "Checked", TikTok: "Sign-in required" };

function setup() {
  const db = new DatabaseSync(":memory:");
  ensureWeddingSearch(db);
  const run = (matches, sources = statuses, time = now) =>
    syncWeddingSearch(db, JSON.stringify({ checkedAt: time.toISOString(), sources, matches }), time);
  return { db, run };
}

test("Search Now queues one studio-wide request, rejects stale cancellation and respects paused sources", () => {
  const { db } = setup();
  const later = new Date(now.getTime() + 5000);
  for (const source of searchSources(db)) setSourceEnabled(db, source.platform, false);
  assert.equal(requestWeddingSearch(db, now), false);
  setSourceEnabled(db, "Facebook", true);
  assert.equal(requestWeddingSearch(db, now), true);
  assert.equal(requestWeddingSearch(db, later), false);
  assert.equal(weddingInbox(db, "New", now).request.requested_at, now.toISOString());
  assert.equal(cancelWeddingSearch(db, now.toISOString()), true);
  assert.equal(requestWeddingSearch(db, later), true);
  assert.equal(cancelWeddingSearch(db, now.toISOString()), false);
  assert.equal(weddingInbox(db, "New", now).request.requested_at, later.toISOString());
});

test("only a valid search started after the request can close it, and retries retain the added count", () => {
  const { db, run } = setup();
  const request = () => weddingInbox(db, "New", now).request;
  const later = new Date(now.getTime() + 5000);
  assert.equal(requestWeddingSearch(db, later), true);
  const previous = JSON.stringify({ checkedAt: now.toISOString(), sources: statuses, matches: [] });
  assert.equal(syncWeddingSearch(db, previous, later), 0);
  assert.equal(request().completed_at, null);
  assert.equal(run([{ ...post, verified: false }], statuses, later), null);
  assert.equal(request().completed_at, null);
  const valid = { ...post, posted: "2026-12-14" };
  assert.equal(run([valid], statuses, later), 1);
  assert.equal(run([valid], statuses, later), 0);
  assert.equal(request().completed_at, later.toISOString());
  assert.equal(request().outcome, "partial");
  assert.equal(request().added, 1);
  assert.equal(cancelWeddingSearch(db, later.toISOString()), false);
});

test("a failed check is distinct from a successful search with zero new matches", () => {
  const { db, run } = setup();
  const failed = { Facebook: "Unavailable", Instagram: "Sign-in required", TikTok: "Unavailable" };
  requestWeddingSearch(db, now);
  assert.equal(run([], failed), 0);
  assert.equal(weddingInbox(db, "New", now).request.outcome, "unavailable");
  const morning = new Date("2026-12-15T14:00:00Z");
  assert.equal(requestWeddingSearch(db, morning), true);
  assert.equal(run([], { ...statuses, TikTok: "Checked" }, morning), 0);
  const { request } = weddingInbox(db, "New", morning);
  assert.equal(request.outcome, "complete");
  assert.equal(request.added, 0);
});

test("bad stored dates cannot break Leads and valid dates retain their calendar day", () => {
  assert.equal(formatLeadDate("2027-02-29"), "Date unavailable");
  for (const date of ["", "unknown", "2027-13-50"]) {
    assert.equal(formatLeadDate(date), "Date unavailable");
    assert.equal(formatNotificationTime(date), "Time unavailable");
  }
  assert.equal(formatLeadDate("2027-04-11"), "Apr 11, 2027");
});

test("day numbers never appear as invented dates and sort below all calendar dates", () => {
  const days = Array.from({ length: 31 }, (_, i) => String(i + 1));
  for (const day of days) assert.equal(formatLeadDate(day), "Date unavailable");
  const dates = [...days, "1969-01-01", "2028-02-29", "2027-07-02T12:00:00Z"];
  const sorted = dates.map(eventDate => ({ eventDate })).sort(byLatestEvent);
  assert.deepEqual(sorted.map(item => item.eventDate), ["2028-02-29", "2027-07-02T12:00:00Z", "1969-01-01", ...days]);
});

test("direct links and duplicate cross-posts are normalized without resetting follow-up status", () => {
  const { db, run } = setup();
  assert.equal(run([post]), 1);
  const [match] = weddingInbox(db, "New", now).matches;
  assert.equal(match.url, "https://www.facebook.com/groups/123/posts/456/");
  assert.equal(setMatchStage(db, match.id, "Dismissed"), true);
  assert.equal(setMatchStage(db, match.id, "Invalid"), false);
  ensureWeddingSearch(db);
  assert.equal(run([
    { ...post, url: "https://m.facebook.com/groups/example/permalink/456/", coverage: "New caption" },
    { ...post, url: "https://www.instagram.com/p/abc_123/" },
  ]), 0);
  assert.equal(weddingInbox(db, "New", now).matches.length, 0);
  assert.equal(weddingInbox(db, "Dismissed", now).matches.length, 1);
});

test("invalid results fail the entire report before advancing any search window", () => {
  const { db, run } = setup();
  for (const invalid of [
    { url: "https://www.facebook.com.fake.test/groups/123/posts/456/" },
    { url: "https://www.instagram.com/example/" }, { url: "javascript:alert(1)" },
    { url: "https://www.tiktok.com/@example/video/123" }, { verified: false },
    { posted: "2026-12-15" }, { posted: "2026-12-11" }, { wedding: "2026-12-13" },
    { wedding: "2027-02-29" }, { wedding: "2027-13" }, { miles: 100.1 }, { miles: -1 },
    { miles: null }, { location: "" }, { coverage: "" },
  ]) assert.equal(run([post, { ...post, ...invalid }]), null);
  assert.equal(syncWeddingSearch(db, "{", now), null);
  assert.ok(searchSources(db).every(source => !source.attempted));
  assert.equal(weddingInbox(db, "New", now).matches.length, 0);
});

test("partial and failed searches do not advance the last successful check", () => {
  const { db, run } = setup();
  assert.equal(run([]), 0);
  const later = new Date("2026-12-15T14:00:00Z");
  assert.equal(run([], { Facebook: "Partial", Instagram: "Unavailable", TikTok: "Checked" }, later), 0);
  assert.deepEqual(searchSources(db).map(source => source.succeeded),
    [now.toISOString(), now.toISOString(), later.toISOString()]);
  assert.equal(run([]), null);
  setSourceEnabled(db, "Facebook", false);
  assert.equal(run([post], statuses, later), null);
  assert.equal(run([], { Instagram: "Checked", TikTok: "Checked" }, later), 0);
  setSourceEnabled(db, "Facebook", true);
  assert.equal(searchSources(db)[0].succeeded, null);
});

test("supports both video platforms, 100-mile boundary, and upcoming month and year filters", () => {
  const { db, run } = setup();
  assert.equal(run([
    { ...post, url: "https://www.tiktok.com/@example/video/123", miles: 100, wedding: "2027" },
    { ...post, url: "https://www.instagram.com/reel/aBc123/" },
  ], { ...statuses, TikTok: "Partial" }), 2);
  assert.equal(weddingInbox(db, "New", new Date("2027-11-01T02:00:00Z")).matches.length, 2);
  assert.equal(weddingInbox(db, "New", new Date("2027-11-01T05:00:00Z")).matches.length, 1);
  assert.equal(weddingInbox(db, "New", new Date("2028-01-01T06:00:00Z")).matches.length, 0);
});
