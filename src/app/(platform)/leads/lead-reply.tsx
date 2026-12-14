"use client";

import { useId, useRef, useState } from "react";
import { filmPortfolio, weddingReel, weddingReplyDraft, weddingReplyRequest, type ReplyTarget } from "@/lib/wedding-reply";
import { businessPortfolios, businessReplyDraft, businessReplyRequest, type BusinessReplyTarget } from "@/lib/business-reply";

export function LeadReply({ target, contacted }: { target: ReplyTarget | BusinessReplyTarget; contacted: boolean }) {
  const business = "service" in target;
  const proposal = business && (target.platform === "Web" || target.engagement === "RFP");
  const subject = business ? target.title : target.location + " request";
  const portfolio = business ? businessPortfolios[target.service] : filmPortfolio;
  const [privateMessage, setPrivateMessage] = useState(() =>
    business && /\b(private message|direct message|DM|PM|inbox me)\b/i.test(target.summary)
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [draft, setDraft] = useState(() => business ? businessReplyDraft(target) : weddingReplyDraft(target));
  const [copied, setCopied] = useState("");
  const [manual, setManual] = useState("");
  const request = business ? businessReplyRequest(target, draft, privateMessage) : weddingReplyRequest(target, draft);
  const ready = !!request && copied === request;
  const draftCopied = !!draft.trim() && copied === draft.trim();

  function edit(value: string) {
    setDraft(value);
    setCopied("");
    setManual("");
  }

  async function copy(value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      setManual("");
    } catch {
      setCopied("");
      setManual(value);
    }
  }

  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-label={`Reply to ${subject}`}
        onClick={() => { setCopied(""); setManual(""); dialog.current?.showModal(); }}
        className="inline-flex items-center gap-2 rounded-full bg-[var(--forest)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--ink)]">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 5 2 12l7 7v-4c6 0 10 1 13 5-1-8-5-11-13-11Z" />
        </svg>
        Reply
      </button>
      <dialog ref={dialog} aria-labelledby={title}
        className="m-auto max-h-[90dvh] w-[min(36rem,92vw)] overflow-y-auto rounded-2xl bg-white p-5 text-[var(--ink)] shadow-2xl backdrop:bg-black/45 sm:p-7">
        <div className="grid gap-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <a href={target.url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-[var(--forest)] hover:underline">
                {target.platform === "Web" ? "View opportunity" : `View ${target.platform} post`} ↗
              </a>
              <h3 id={title} className="mt-1 text-xl font-semibold">{business ? subject : "Reply to the " + subject}</h3>
            </div>
            <button type="button" className="rounded-full border border-black/10 px-3 py-1.5 text-sm hover:bg-black/5"
              onClick={() => dialog.current?.close()}>Close</button>
          </div>
          {contacted && <p className="rounded-lg bg-orange-50 p-3 text-sm text-orange-900">
            This request is marked Contacted. Check the original request before sending another reply.
          </p>}
          {business && <p className="rounded-xl bg-[#fbf8f3] p-3 text-sm leading-6">{target.summary}</p>}
          {business && !proposal && (
            <label className="grid gap-2 text-sm font-semibold">
              Reply method
              <select className="rounded-lg border border-black/15 bg-white p-2 text-base font-normal"
                value={privateMessage ? "message" : "comment"}
                onChange={event => { setPrivateMessage(event.target.value === "message"); edit(draft); }}>
                <option value="comment">Public comment</option>
                <option value="message">Private message</option>
              </select>
            </label>
          )}
          <label className="grid gap-2 text-sm font-semibold">
            {proposal ? (target.engagement === "RFP" ? "Proposal introduction" : "Proposal draft") : business ? "Your reply" : "Public comment"}
            <textarea rows={8} value={draft} onChange={event => edit(event.target.value)}
              className="w-full resize-y rounded-xl border border-black/15 bg-[#fbf8f3] p-3 text-base font-normal leading-6 focus:outline-[var(--forest)]" />
          </label>
          <div className="flex flex-wrap gap-3 text-sm font-semibold text-[var(--forest)]">
            {!draft.includes(portfolio) && <button type="button" className="hover:underline"
              onClick={() => edit([draft.trimEnd(), portfolio].filter(Boolean).join("\n\n"))}>+ Add portfolio</button>}
            {!business && !draft.includes(weddingReel) && <button type="button" className="hover:underline"
              onClick={() => edit([draft.trimEnd(), "Here’s a teaser from Kennedy and Chris’s wedding at The Providence Cotton Mill 🤍\n" + weddingReel].filter(Boolean).join("\n\n"))}>
              + Add Kennedy &amp; Chris’s reel
            </button>}
          </div>
          <p className="text-sm leading-6 text-[var(--muted)]">
            {proposal ? "Copy the draft to use on the original site, or send the request to Codex to check the requirements and prepare a proposal for review. You’ll submit it yourself."
              : business ? "Check the requested reply method and add any requested details. Send the copied request in Codex chat to authorize the selected Facebook reply."
              : "Copy the request, then paste and send it in your StudioFlow Codex chat. It includes the original post link and your comment. Copying leaves the lead status unchanged."}
          </p>
          <div className="flex flex-wrap gap-2 text-sm font-semibold">
            {business && <button type="button" onClick={() => copy(draft.trim())} disabled={!request}
              className="grow rounded-full border border-black/15 px-4 py-3 hover:bg-black/5 disabled:opacity-50">
              {draftCopied ? "Draft copied" : "Copy draft"}
            </button>}
            <button type="button" onClick={() => copy(request)} disabled={!request}
              className="grow rounded-full bg-[var(--forest)] px-4 py-3 text-white hover:bg-[var(--ink)] disabled:opacity-50">
              {ready ? "Copy again" : "Copy request for Codex"}
            </button>
          </div>
          <div role="status" className="text-sm text-[var(--forest)]">
            {ready && (proposal ? "Copied. Paste into Codex for review. Nothing has been submitted."
              : "Copied. Paste into Codex and send to authorize this reply. Nothing has been sent yet.")}
            {draftCopied && "Draft copied. Nothing has been sent and the lead status is unchanged."}
            {manual && "Clipboard access is unavailable. Select and copy the text below."}
          </div>
          {manual && <textarea readOnly aria-label={manual === request ? "Request for Codex" : "Reply draft"} rows={6} value={manual}
            onFocus={event => event.target.select()} className="rounded-lg border border-black/15 p-3 text-sm" />}
        </div>
      </dialog>
    </>
  );
}
