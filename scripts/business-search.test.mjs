import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  businessInbox, cancelLeadSearch, ensureLeadSearch, importBusinessLaunch,
  requestLeadSearch, searchSources, setMatchStage, setSourceEnabled, syncLeadSearch, weddingInbox,
} from "../src/lib/lead-search.ts";

const launch = JSON.parse(readFileSync(new URL("../src/lib/business-launch.json", import.meta.url), "utf8"));
const now = new Date(launch.checkedAt);
const [local, rfp, remote] = launch.matches;
const sources = { Facebook: "Checked", Web: "Checked" };

function setup() {
  const db = new DatabaseSync(":memory:");
  ensureLeadSearch(db);
  const run = (matches, outcomes = sources, time = now) =>
    syncLeadSearch(db, JSON.stringify({ checkedAt: time.toISOString(), sources: outcomes, matches }), time, "business");
  const inbox = (stage = "New", service = "", time = now) => businessInbox(db, stage, service, time);
  return { db, run, inbox };
}

test("reviewed launch only populates a fresh business inbox once and filters by service", () => {
  const { db, inbox } = setup();
  assert.equal(importBusinessLaunch(db, launch, now), 5);
  assert.equal(inbox().matches.length, 5);
  assert.equal(inbox("New", "Videography").matches.length, 2);
  for (const service of ["SEO", "Social media editing", "Web design"]) {
    assert.equal(inbox("New", service).matches[0].service, service);
  }
  assert.equal(weddingInbox(db, "New", now).matches.length, 0);
  assert.equal(importBusinessLaunch(db, launch, now), undefined);
  assert.equal(importBusinessLaunch(setup().db, launch, new Date("2026-12-23T14:00:00Z")), undefined);
  assert.ok(inbox().sources.every(s => s.outcome === "Partial" && !s.succeeded));
});

test("invalid reports leave all leads, timestamps and requests untouched", () => {
  const { db, run, inbox } = setup();
  requestLeadSearch(db, now, "business");
  for (const bad of [
    { paid: false }, { verified: false }, { engagement: "Full time" }, { service: "Photography" },
    { location: "Remote" }, { location: "U.S. remote", miles: 0 }, { location: "London, UK", miles: 1 },
    { location: "Charlotte, NC", miles: 101 }, { posted: "2026-12-01" }, { posted: "2026-12-15" },
    { deadline: "2026-12-13" }, { engagement: "RFP", deadline: "" }, { platform: "Facebook" },
    { url: local.url }, { url: "https://example.com/" }, { url: "javascript:alert(1)" },
  ]) assert.equal(run([local, { ...remote, ...bad }]), null, JSON.stringify(bad));
  assert.equal(run([remote], { Facebook: "Checked", Web: "Unavailable" }), null);
  assert.equal(inbox().matches.length, 0);
  assert.ok(inbox().sources.every(s => s.attempted === null));
  assert.equal(inbox().request.completed_at, null);
});

test("retries, tracking parameters and cross-posts never reopen dismissed leads", () => {
  const { db, run, inbox } = setup();
  assert.equal(run([remote, local]), 2);
  const id = inbox("New", "SEO").matches[0].id;
  assert.ok(setMatchStage(db, id, "Dismissed", "business"));
  assert.equal(run([{ ...remote, url: remote.url + "?utm_source=google", title: "New title" },
    { ...remote, platform: "Facebook", url: "https://www.facebook.com/group/posts/98765/" },
    { ...local, url: local.url.replace("/posts/", "/permalink/") }]), 0);
  assert.equal(inbox("Dismissed").matches.length, 1);
  assert.equal(inbox().matches.length, 1);
  assert.equal(run([rfp]), null);
});

test("allow older open RFPs, expire New after Eastern deadline, preserve Saved", () => {
  const { db, run, inbox } = setup();
  assert.equal(run([{ ...rfp, posted: "2026-11-18", miles: 100 }]), 1);
  const id = inbox().matches[0].id;
  const after = new Date("2027-01-13T05:00:00Z");
  assert.equal(inbox("New", "", new Date(after.getTime() - 1)).matches.length, 1);
  assert.equal(inbox("New", "", after).matches.length, 0);
  assert.ok(setMatchStage(db, id, "Saved", "business"));
  assert.equal(inbox("Saved", "", after).matches.length, 1);
});

test("business pause, cancellation, sync and source windows are independent from weddings", () => {
  const { db, run, inbox } = setup();
  assert.ok(requestLeadSearch(db, now));
  assert.ok(requestLeadSearch(db, now, "business"));
  assert.ok(cancelLeadSearch(db, now.toISOString(), "business"));
  assert.ok(requestLeadSearch(db, now, "business"));
  setSourceEnabled(db, "Facebook", false, "business");
  assert.equal(run([local], { Web: "Checked" }), null);
  assert.equal(run([remote]), null);
  assert.equal(run([remote], { Web: "Partial" }), 1);
  assert.equal(inbox().request.outcome, "partial");
  assert.equal(weddingInbox(db, "New", now).request.completed_at, null);
  assert.ok(searchSources(db).every(s => s.enabled && !s.attempted));
  assert.equal(run([rfp], { Web: "Checked" }), 1);
  assert.equal(inbox().sources.find(s => s.platform === "Web").succeeded, now.toISOString());
  setSourceEnabled(db, "Web", false, "business");
  assert.equal(requestLeadSearch(db, now, "business"), false);
});
