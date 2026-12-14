import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { inquiryError, reserveInquirySlot, todayAtStudio } from "../src/lib/public-inquiry.ts";

const wedding = {
  name: "Renée O’Neill",
  email: "r.e.n.e.e.o.neill+photos@gmail.com",
  service: "Wedding",
  venueLocation: "Hickory, NC",
  eventDate: "2027-05-31",
  notes: "Are you available for a small wedding?",
  websiteUrl: "",
};
const validate = (fields) => inquiryError({ ...wedding, ...fields }, "2026-12-14");

test("blocks automated submissions even when other fields are plausible", () => {
  const generatedName = "UDFdSYUGwYaBfjtlFzjAftqb";
  assert.ok(validate({ name: generatedName, eventDate: "1970-05-31", notes: "5555550123" }));
  assert.equal(validate({ name: generatedName }), "name");
  assert.equal(validate({ notes: "+1 (555) 555-0123" }), "details");
  assert.equal(validate({ websiteUrl: "https://example.org" }), "invalid");
  assert.equal(validate({ email: "a@b..com" }), "email");
  assert.equal(validate({ email: "x@example.org,y@example.org" }), "email");
  assert.equal(validate({ service: "Unknown" }), "missing");
});

test("uses the studio's calendar day and checks real wedding dates", () => {
  assert.equal(todayAtStudio(new Date("2026-12-14T04:59:59Z")), "2026-12-13");
  assert.equal(todayAtStudio(new Date("2026-12-14T05:00:00Z")), "2026-12-14");
  assert.equal(validate({ eventDate: "2026-12-14" }), null);
  assert.equal(validate({ eventDate: "1970-05-31" }), "wedding-date");
  assert.equal(validate({ eventDate: "" }), "wedding-date");
  assert.equal(validate({ eventDate: "2027-02-29" }), "date");
  assert.equal(validate({ venueLocation: "" }), "venue");
});

test("allows dotted addresses, international names and optional non-wedding dates", () => {
  assert.equal(validate({}), null);
  assert.equal(validate({ name: "林美", notes: "请问婚礼摄影的价格？" }), null);
  for (const service of ["Business", "Other"]) {
    assert.equal(validate({ service, eventDate: "", venueLocation: "", notes: "Pricing?" }), null);
  }
});

test("limits Gmail aliases together and releases each slot after 15 minutes", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const submit = (email, time) => reserveInquirySlot(db, email, time);
    assert.equal(submit("company@gmail.com", 0), true);
    assert.equal(submit("c.o.m.p.a.n.y@gmail.com", 1), true);
    assert.equal(submit("company+photos@googlemail.com", 2), true);
    assert.equal(submit("company@gmail.com", 899999), false);
    assert.equal(submit("different@gmail.com", 899999), true);
    assert.equal(submit("company@gmail.com", 900000), true);
    assert.equal(submit("company@gmail.com", 900000), false);
  } finally {
    db.close();
  }
});
