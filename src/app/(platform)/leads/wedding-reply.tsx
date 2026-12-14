"use client";

import { useId, useRef, useState } from "react";
import { filmPortfolio, weddingReel, weddingReplyDraft, weddingReplyRequest, type ReplyTarget } from "@/lib/wedding-reply";

export function WeddingReply({ target, contacted }: { target: ReplyTarget; contacted: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [draft, setDraft] = useState(() => weddingReplyDraft(target));
  const [copied, setCopied] = useState("");
  const [manual, setManual] = useState(false);
  const request = weddingReplyRequest(target, draft);
  const ready = !!request && copied === request;

  function edit(value: string) {
    setDraft(value);
    setCopied("");
    setManual(false);
  }

  async function copyRequest() {
    if (!request) return;
    try {
      await navigator.clipboard.writeText(request);
      setCopied(request);
      setManual(false);
    } catch {
      setManual(true);
    }
  }

  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-label={`Reply to ${target.location} request`}
        onClick={() => { setCopied(""); setManual(false); dialog.current?.showModal(); }}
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
                View {target.platform} post ↗
              </a>
              <h3 id={title} className="mt-1 text-xl font-semibold">Reply to the {target.location} request</h3>
            </div>
            <button type="button" className="rounded-full border border-black/10 px-3 py-1.5 text-sm hover:bg-black/5"
              onClick={() => dialog.current?.close()}>Close</button>
          </div>
          {contacted && <p className="rounded-lg bg-orange-50 p-3 text-sm text-orange-900">
            This request is marked Contacted. Check the original post before sending another reply.
          </p>}
          <label className="grid gap-2 text-sm font-semibold">
            Public comment
            <textarea rows={8} value={draft} onChange={event => edit(event.target.value)}
              className="w-full resize-y rounded-xl border border-black/15 bg-[#fbf8f3] p-3 text-base font-normal leading-6 focus:outline-[var(--forest)]" />
          </label>
          <div className="flex flex-wrap gap-3 text-sm font-semibold text-[var(--forest)]">
            {!draft.includes(filmPortfolio) && <button type="button" className="hover:underline"
              onClick={() => edit([draft.trimEnd(), filmPortfolio].filter(Boolean).join("\n\n"))}>+ Add portfolio</button>}
            {!draft.includes(weddingReel) && <button type="button" className="hover:underline"
              onClick={() => edit([draft.trimEnd(), "Here’s a teaser from Kennedy and Chris’s wedding at The Providence Cotton Mill 🤍\n" + weddingReel].filter(Boolean).join("\n\n"))}>
              + Add Kennedy &amp; Chris’s reel
            </button>}
          </div>
          <p className="text-sm leading-6 text-[var(--muted)]">
            Copy the request, then paste and send it in your StudioFlow Codex chat. It includes the original post link and your comment. Copying leaves the lead status unchanged.
          </p>
          <button type="button" onClick={copyRequest} disabled={!request}
            className="rounded-full bg-[var(--forest)] px-4 py-3 text-sm font-semibold text-white hover:bg-[var(--ink)] disabled:opacity-50">
            {ready ? "Copy again" : "Copy request for Codex"}
          </button>
          <div role="status" className="text-sm text-[var(--forest)]">
            {ready && "Copied. Paste into Codex and send to authorize this reply. Nothing has been posted yet."}
            {manual && "Clipboard access is unavailable. Select and copy the request below."}
          </div>
          {manual && <textarea readOnly aria-label="Request for Codex" rows={6} value={request}
            onFocus={event => event.target.select()} className="rounded-lg border border-black/15 p-3 text-sm" />}
        </div>
      </dialog>
    </>
  );
}
