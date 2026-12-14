import assert from "node:assert/strict";
import test from "node:test";
import { filmPortfolio, weddingReel, weddingReplyDraft, weddingReplyRequest } from "../src/lib/wedding-reply.ts";

const target = {
  platform: "Facebook",
  wedding: "2027-10-02",
  location: "Mooresville & Lexington, NC",
  url: "https://www.facebook.com/groups/123/posts/456/",
};

test("Facebook draft uses the supplied date and towns without promising availability", () => {
  const draft = weddingReplyDraft(target);
  assert.ok(draft.includes("Mooresville & Lexington on October 2, 2027"));
  assert.ok(draft.includes(filmPortfolio));
  assert.ok(!draft.includes(weddingReel));
  assert.doesNotMatch(draft, /available|\$/i);
});

test("partial wedding dates retain their precision and short drafts omit links", () => {
  assert.match(weddingReplyDraft({ ...target, location: "Shelby, NC", wedding: "2027-10" }), /Shelby in October 2027\./);
  for (const platform of ["Instagram", "TikTok"]) {
    const draft = weddingReplyDraft({ ...target, platform, wedding: "2027" });
    assert.match(draft, /in 2027\.$/);
    assert.doesNotMatch(draft, /https:|October/);
  }
});

test("the handoff uses only the edited wording, optional reel and intended original post", () => {
  const text = "Thanks for sharing 🤍\n\n" + weddingReel;
  const request = weddingReplyRequest(target, text);
  assert.ok(request.endsWith("\n\n" + text));
  assert.equal(request.split(target.url).length, 2);
  assert.ok(!request.includes(filmPortfolio));
  assert.match(request, /already replied/);
  assert.match(request, /one public comment/);
  assert.equal(weddingReplyRequest(target, "  \n\t"), "");
});
