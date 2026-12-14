import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

const studioDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function todayAtStudio(now = new Date()) {
  return studioDate.format(now);
}

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function looksGenerated(value: string) {
  // Only flag long, uninterrupted strings with repeated changes of case.
  return /^[a-zA-Z]{16,}$/.test(value) && (value.match(/[a-z][A-Z]/g)?.length ?? 0) >= 4;
}

function isContactEmail(email: string) {
  if (email.length > 254 || !/^[^\s@<>,;:"]+@[^\s@]+$/.test(email)) return false;
  const [local, domain] = email.split("@");
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  const labels = domain.split(".");
  return labels.length >= 2 && labels.every((label) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label));
}

type Inquiry = {
  name: string;
  email: string;
  service: string;
  eventDate: string;
  venueLocation: string;
  notes: string;
  websiteUrl: string;
};

export function inquiryError(input: Inquiry, today = todayAtStudio()) {
  const { name, email, service, eventDate, venueLocation, notes, websiteUrl } = input;
  if (websiteUrl) return "invalid";
  if (!name || !email || !notes || !["Wedding", "Business", "Other"].includes(service)) return "missing";
  if (name.length > 150 || /[\r\n<>]/.test(name) || looksGenerated(name)) return "name";
  if (!isContactEmail(email)) return "email";
  if (service === "Wedding" && !venueLocation) return "venue";
  if (eventDate && !isCalendarDate(eventDate)) return "date";
  if (service === "Wedding" && (!eventDate || eventDate < today)) return "wedding-date";
  if (!/\p{L}/u.test(notes) || looksGenerated(notes)) return "details";
  return null;
}

export function reserveInquirySlot(db: DatabaseSync, email: string, now = Date.now()) {
  const [local, domain] = email.toLowerCase().split("@");
  // Count Gmail aliases together without changing the address used for replies.
  const mailbox = domain === "gmail.com" || domain === "googlemail.com"
    ? `${local.split("+")[0].replaceAll(".", "")}@gmail.com`
    : email.toLowerCase();
  const sender = createHash("sha256").update(mailbox).digest("hex");
  const cutoff = now - 15 * 60 * 1000;

  db.exec(`CREATE TABLE IF NOT EXISTS inquiry_submissions (
    sender_hash TEXT NOT NULL,
    submitted_at INTEGER NOT NULL
  )`);
  db.prepare("DELETE FROM inquiry_submissions WHERE submitted_at <= ?").run(cutoff);
  const result = db.prepare(
    `INSERT INTO inquiry_submissions (sender_hash, submitted_at)
     SELECT ?, ? WHERE (SELECT COUNT(*) FROM inquiry_submissions WHERE sender_hash = ?) < 3`
  ).run(sender, now, sender);
  return result.changes === 1;
}
