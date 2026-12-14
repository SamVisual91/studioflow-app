"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

export function SearchButton({ paused }: { paused: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={paused || pending}
      className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--forest)] px-5 py-3 text-sm font-semibold text-white hover:bg-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-50">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="10.5" cy="10.5" r="7.5" />
        <path d="m16 16 5 5" strokeLinecap="round" />
      </svg>
      {pending ? "Queuing…" : "Search Now"}
    </button>
  );
}

export function ChatRequest({ business }: { business: boolean }) {
  const message = business
    ? "Run the queued StudioFlow Business search now on Facebook and the web. Save verified paid videography, social media editing, web design and SEO projects within 100 miles of Hickory or open to U.S. remote providers. Exclude staff jobs and do not contact anyone."
    : "Run the queued StudioFlow wedding search now and save verified matches to Leads.";
  const router = useRouter();
  const [status, setStatus] = useState<"idle" | "copied" | "manual">("idle");

  useEffect(() => {
    // Check for the saved report when the user comes back from chat.
    const refresh = () => {
      if (document.visibilityState === "visible" && !document.querySelector("textarea:focus")) router.refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setStatus("copied");
    } catch {
      setStatus("manual");
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <p className="select-all rounded-lg border border-black/10 bg-white px-3 py-2">{message}</p>
      <button type="button" onClick={copy} className="rounded-full bg-[var(--forest)] px-4 py-2 font-semibold text-white hover:bg-[var(--ink)]">
        Copy chat request
      </button>
      <span role="status" className="text-[var(--muted)]">
        {status === "copied" ? "Copied. Paste and send it in your Codex chat." :
          status === "manual" ? "Select and copy the message above, then send it in Codex." : ""}
      </span>
    </div>
  );
}
