import assert from "node:assert/strict";
import test from "node:test";
import { businessPortfolios, businessReplyDraft, businessReplyRequest } from "../src/lib/business-reply.ts";

const target = {
  platform: "Facebook", location: "Charlotte, NC", title: "Local business videos",
  service: "Videography", engagement: "Freelance", summary: "Please send a private message.",
  url: "https://www.facebook.com/groups/123/posts/456/",
};

test("business drafts fit the service without inventing rates or including wedding links", () => {
  const draft = businessReplyDraft(target);
  assert.match(draft, /Charlotte/);
  assert.match(draft, /filming/);
  for (const [service, wording] of [
    ["Videography", /filming/], ["Social media editing", /captions/],
    ["Web design", /site/], ["SEO", /search/],
  ]) {
    const remote = businessReplyDraft({ ...target, location: "U.S. remote", service });
    assert.match(remote, wording);
    assert.doesNotMatch(remote, /U.S. remote|Charlotte|available|\$|wedding|https:/i);
    assert.doesNotMatch(businessPortfolios[service], /wedding/);
  }
});

test("Facebook handoff uses the chosen channel and the edited text only", () => {
  const text = "Thanks!\n" + businessPortfolios.Videography;
  const comment = businessReplyRequest(target, text, false);
  const message = businessReplyRequest(target, text, true);
  assert.match(comment, /one public Facebook comment/);
  assert.match(comment, /Do not send private messages/);
  assert.match(message, /one private Facebook message/);
  assert.match(message, /Do not comment publicly/);
  for (const request of [comment, message]) {
    assert.equal(request.split(target.url).length, 2);
    assert.ok(request.endsWith("\n\n" + text));
    assert.ok(!request.includes(target.summary));
    assert.match(request, /already replied/);
  }
  assert.equal(businessReplyRequest(target, "   ", true), "");
});

test("web and RFP requests only prepare proposals for review even for Facebook RFPs", () => {
  const rfp = { ...target, engagement: "RFP" };
  assert.ok(businessReplyDraft(rfp).includes(target.title));
  for (const lead of [rfp, { ...target, platform: "Web", url: "https://example.org/brief" }]) {
    const request = businessReplyRequest(lead, "Edited draft", true);
    assert.ok(request.includes(lead.url));
    assert.match(request, /proposal for my review/);
    assert.match(request, /Do not contact anyone, submit anything/);
    assert.doesNotMatch(request, /Facebook comment|private Facebook message/);
    assert.ok(request.endsWith("Edited draft"));
  }
});
