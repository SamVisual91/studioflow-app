import Link from "next/link";
import { SectionHeader } from "@/components/dashboard-ui";
import { getDb } from "@/lib/db";
import { formatLeadDate } from "@/lib/formatters";
import { ensureWeddingSearch, stages, weddingInbox, type SearchSource } from "@/lib/wedding-search";
import { cancelSearchAction, requestSearchAction, syncSearchAction, toggleSourceAction, updateMatchAction } from "./search-actions";
import { ChatRequest, SearchButton } from "./search-request";
import { WeddingReply } from "./wedding-reply";

const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});

const searchLinks = {
  Facebook: "https://www.facebook.com/search/posts/?q=" + encodeURIComponent("looking for wedding videographer North Carolina"),
  Instagram: "https://www.instagram.com/explore/search/keyword/?q=" + encodeURIComponent("looking for wedding videographer NC"),
  TikTok: "https://www.tiktok.com/search?q=" + encodeURIComponent("need a wedding videographer NC"),
};

function weddingLabel(value: string) {
  if (value.length === 4) return value;
  if (value.length === 7) return new Date(value + "-01T00:00:00").toLocaleDateString("en-US", { month: "long", year: "numeric" });
  return formatLeadDate(value);
}

function SourceCard({ source }: { source: SearchSource }) {
  const { platform, enabled, attempted, succeeded, outcome } = source;
  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-black/[0.07] bg-white/90 p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{platform}</h3>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${!enabled || !outcome ? "bg-black/5" :
          outcome === "Checked" ? "bg-emerald-50 text-[var(--forest)]" : "bg-orange-50 text-orange-800"}`}>
          {enabled ? outcome ?? "Awaiting first check" : "Paused"}
        </span>
      </div>
      <div className="grow text-[var(--muted)]">
        {attempted && attempted !== succeeded && <p>Last attempt {eastern.format(new Date(attempted))}</p>}
        {enabled ? <p>{succeeded ? "Last complete check " + eastern.format(new Date(succeeded)) : "Start with the last 24 hours."}</p>
          : <p>Skipped during the morning search.</p>}
      </div>
      <div className="flex items-center justify-between border-t border-black/5 pt-3 font-semibold">
        <a className="text-[var(--forest)] hover:underline" href={searchLinks[platform]} target="_blank" rel="noopener noreferrer">
          Search {platform} ↗
        </a>
        <form action={toggleSourceAction}>
          <input type="hidden" name="platform" value={platform} />
          <button name="enabled" value={enabled ? "0" : "1"} aria-label={(enabled ? "Pause " : "Resume ") + platform}
            className="text-[var(--muted)] hover:text-[var(--ink)]">{enabled ? "Pause" : "Resume"}</button>
        </form>
      </div>
    </article>
  );
}

export function WeddingSearch({ stage: filter, sync }: { stage: unknown; sync: unknown }) {
  const db = getDb();
  ensureWeddingSearch(db);
  const { stage, matches, sources, request } = weddingInbox(db, filter);
  const paused = sources.every(source => !source.enabled);
  const report = {
    checkedAt: new Date().toISOString(),
    sources: Object.fromEntries(sources.filter(source => source.enabled).map(source => [source.platform, "Unavailable"])),
    matches: [],
  };
  return (
    <>
      <SectionHeader eyebrow="Leads" title="Wedding videography"
        copy="Requests for video coverage at upcoming weddings within 100 miles of Hickory, NC. Photo and video packages qualify when the couple needs both." />
      <section className="grid gap-4">
        <div className="grid gap-4 rounded-2xl border border-black/[0.07] bg-white/90 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-2xl">
              <h2 className="text-lg font-semibold">{paused ? "Search paused" : "Daily search · 9 AM Eastern"}</h2>
              <p className="mt-1 text-sm leading-6 text-[var(--muted)]">
                {paused ? "Resume at least one platform to search." :
                  "Keep the computer running Codex online and signed in to StudioFlow."}
              </p>
              {!paused && (!request || request.completed_at) && (
                <p className="text-sm leading-6 text-[var(--muted)]">
                  Search Now queues a request. Send it in Codex chat to run before the next daily search.
                </p>
              )}
            </div>
            {request && !request.completed_at ? (
              <form action={cancelSearchAction}>
                <input type="hidden" name="requestedAt" value={request.requested_at} />
                <button className="rounded-full border border-black/15 px-4 py-2 text-sm font-semibold hover:bg-black/5">
                  Cancel request
                </button>
              </form>
            ) : (
              <form action={requestSearchAction}>
                <SearchButton paused={paused} />
              </form>
            )}
          </div>
          {request && !request.completed_at && (
            <div className="grid gap-3 border-t border-black/10 pt-4">
              <p role="status" className="font-semibold text-[var(--forest)]">
                Search queued · {eastern.format(new Date(request.requested_at))}
              </p>
              {!paused && <>
                <p className="text-sm text-[var(--muted)]">
                  Send this message in your StudioFlow Codex chat for immediate pickup, or wait for the next 9 AM search.
                </p>
                <ChatRequest />
              </>}
            </div>
          )}
          {request?.completed_at && (
            <p role="status" className="border-t border-black/10 pt-3 text-sm text-[var(--muted)]">
              Last requested search · {eastern.format(new Date(request.completed_at))} · {" "}
              {request.outcome === "unavailable" ? "Couldn’t check any platforms. Review access below." :
                `${request.added} new ${request.added === 1 ? "match" : "matches"}${request.outcome === "partial" ? " · Limited coverage" : ""}`}
            </p>
          )}
        </div>
        <div className="grid gap-3 xl:grid-cols-3">
          {sources.map(source => <SourceCard key={source.platform} source={source} />)}
        </div>
        {sync === "invalid" ? <p role="alert" className="text-sm text-orange-800">Search results weren’t saved. Check the sources, post links, dates and distance, then try again.</p> :
          typeof sync === "string" && /^\d{1,2}$/.test(sync) ?
            <p role="status" className="text-sm text-[var(--forest)]">Search recorded. Added {sync} new {sync === "1" ? "request" : "requests"}.</p> : null}
      </section>
      <section className="min-w-0 rounded-2xl border border-black/[0.06] bg-white/90 p-5 shadow-[0_14px_36px_rgba(31,27,24,0.04)] sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-xl font-semibold">Requests <span className="text-[var(--muted)]">({matches.length})</span></h2>
          <nav className="flex flex-wrap gap-1 text-sm" aria-label="Request status">
            {stages.map(option => (
              <Link key={option} href={"/leads?tab=search&stage=" + option} aria-current={stage === option ? "page" : undefined}
                className={`rounded-full px-3 py-2 font-semibold ${stage === option ? "bg-[var(--forest)] text-white" : "text-[var(--muted)] hover:bg-black/5"}`}>
                {option}
              </Link>
            ))}
          </nav>
        </div>
        {matches.length === 0 && (
          <div className="mt-5 rounded-xl bg-[#fbf8f3] px-4 py-9 text-center">
            <h3 className="font-semibold">No {stage.toLowerCase()} requests</h3>
            <p className="mt-2 text-sm text-[var(--muted)]">{stage === "New"
              ? "Verified posts will appear here with a link to the original request."
              : "Change a request’s status to move it here."}</p>
          </div>
        )}
        {matches.map(match => (
          <article key={match.id} className="mt-5 grid gap-3 border-t border-black/10 pt-5 [overflow-wrap:anywhere]">
            <p className="text-xs font-semibold uppercase tracking-widest text-[var(--muted)]">
              {match.platform} · Posted {formatLeadDate(match.posted)}
            </p>
            <h3 className="text-xl font-semibold">{match.location} · {weddingLabel(match.wedding)}</h3>
            <p className="text-sm text-[var(--muted)]">{match.miles} mi from Hickory · {match.budget || "Budget unstated"}</p>
            <p className="max-w-3xl text-sm leading-6">{match.coverage}</p>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <WeddingReply contacted={stage === "Contacted"} target={{
                  platform: match.platform, location: match.location, wedding: match.wedding, url: match.url,
                }} />
                <a className="text-sm font-semibold text-[var(--ink)] hover:underline"
                  href={match.url} target="_blank" rel="noopener noreferrer">View original post ↗</a>
              </div>
              <form action={updateMatchAction} className="flex flex-wrap items-center gap-2 text-sm">
                <input type="hidden" name="id" value={match.id} />
                <select className="rounded-full border border-black/10 px-3 py-2" name="stage" aria-label={"Status for " + match.location} defaultValue={stage}>
                  {stages.map(option => <option key={option}>{option}</option>)}
                </select>
                <button className="px-2 py-2 font-semibold text-[var(--forest)]">Update status</button>
              </form>
            </div>
          </article>
        ))}
      </section>
      {!paused && <details className="text-sm text-[var(--muted)]">
        <summary className="w-fit font-semibold">Record search results</summary>
        <form className="mt-3 grid gap-3" action={syncSearchAction}>
          <label htmlFor="results">Codex search report</label>
          <p>Use the search start time and include only the active sources. Mark each one Checked, Partial, Sign-in required or Unavailable. Only Checked advances the search window.</p>
          <textarea id="results" name="results" required maxLength={100000} rows={6} placeholder={JSON.stringify(report, null, 2)}
            className="min-w-0 rounded-xl border border-black/10 bg-white p-4 font-mono text-xs" />
          <button className="w-fit rounded-full bg-[var(--forest)] px-4 py-2 font-semibold text-white">Save search results</button>
        </form>
      </details>}
    </>
  );
}
