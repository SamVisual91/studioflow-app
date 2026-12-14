import Link from "next/link";
import { SectionHeader } from "@/components/dashboard-ui";
import { getDb } from "@/lib/db";
import { formatLeadDate } from "@/lib/formatters";
import {
  businessInbox, ensureLeadSearch, importBusinessLaunch, services, stages, weddingInbox,
  type BusinessMatch, type SearchKind, type SearchSource,
} from "@/lib/lead-search";
import launchReport from "@/lib/business-launch.json";
import { cancelSearchAction, requestSearchAction, syncSearchAction, toggleSourceAction, updateMatchAction } from "./search-actions";
import { ChatRequest, SearchButton } from "./search-request";
import { LeadReply } from "./lead-reply";

const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});

const searchLinks = {
  Web: "https://www.google.com/search?q=" + encodeURIComponent('("RFP" OR "freelance" OR "seeking") ("videography" OR "social media editor" OR "web design" OR "SEO") ("Charlotte" OR "Asheville" OR "Hickory" OR "US remote")'),
  Facebook: "https://www.facebook.com/search/posts/?q=" + encodeURIComponent("looking for wedding videographer North Carolina"),
  Instagram: "https://www.instagram.com/explore/search/keyword/?q=" + encodeURIComponent("looking for wedding videographer NC"),
  TikTok: "https://www.tiktok.com/search?q=" + encodeURIComponent("need a wedding videographer NC"),
};

function weddingLabel(value: string) {
  if (value.length === 4) return value;
  if (value.length === 7) return new Date(value + "-01T00:00:00").toLocaleDateString("en-US", { month: "long", year: "numeric" });
  return formatLeadDate(value);
}

function SourceCard({ source, kind }: { source: SearchSource; kind: SearchKind }) {
  const business = kind === "business";
  const { platform, enabled, attempted, succeeded, outcome } = source;
  const href = business && platform === "Facebook"
    ? "https://www.facebook.com/search/posts/?q=" + encodeURIComponent("looking for a videographer for my business Charlotte NC")
    : searchLinks[platform];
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
        {enabled ? <p>{succeeded ? "Last complete check " + eastern.format(new Date(succeeded)) : business ? "First check covers 7 days and open RFPs from the last 30 days." : "Start with the last 24 hours."}</p>
          : <p>Skipped during the morning search.</p>}
      </div>
      <div className="flex items-center justify-between border-t border-black/5 pt-3 font-semibold">
        <a className="text-[var(--forest)] hover:underline" href={href} target="_blank" rel="noopener noreferrer">
          Search {platform === "Web" ? "the web" : platform} ↗
        </a>
        <form action={toggleSourceAction}>
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="platform" value={platform} />
          <button name="enabled" value={enabled ? "0" : "1"} aria-label={(enabled ? "Pause " : "Resume ") + platform}
            className="text-[var(--muted)] hover:text-[var(--ink)]">{enabled ? "Pause" : "Resume"}</button>
        </form>
      </div>
    </article>
  );
}

function BusinessDetails({ lead }: { lead: BusinessMatch }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
        <span className="rounded-full bg-emerald-50 px-3 py-1 text-[var(--forest)]">{lead.service}</span>
        <span className="text-[var(--muted)]">{lead.engagement} · {lead.platform} · Posted {formatLeadDate(lead.posted)}</span>
      </div>
      <div>
        <h3 className="text-xl font-semibold">{lead.title}</h3>
        <p className="mt-1 text-sm text-[var(--muted)]">
          {lead.company} · {lead.location}{lead.miles !== null && ` · ${lead.miles} mi from Hickory`}
        </p>
      </div>
      <p className="max-w-3xl text-sm leading-6">{lead.summary}</p>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm font-semibold">
        <span>{lead.budget || "Budget unstated"}</span>
        {lead.deadline && <span className="text-orange-800">Due {formatLeadDate(lead.deadline)}</span>}
      </div>
    </>
  );
}

function ServiceFilter({ stage, selected }: { stage: string; selected: string }) {
  return (
    <nav className="mt-4 flex flex-wrap gap-2 text-xs font-semibold" aria-label="Filter business leads by service">
      {["", ...services].map(service => (
        <Link key={service} href={{ pathname: "/leads", query: { tab: "business", stage, ...(service ? { service } : {}) } }}
          aria-current={service === selected ? "page" : undefined}
          className={`rounded-full border px-3 py-2 ${service === selected ? "border-[var(--ink)] bg-[var(--ink)] text-white" : "border-black/10 hover:bg-black/5"}`}>
          {service || "All services"}
        </Link>
      ))}
    </nav>
  );
}

export function LeadSearch({ kind, stage: filter, sync, service }: {
  kind: SearchKind; stage: unknown; sync: unknown; service: unknown;
}) {
  const db = getDb();
  const business = kind === "business";
  const tab = business ? "business" : "search";
  ensureLeadSearch(db);
  if (business) importBusinessLaunch(db, launchReport);
  const inbox = business ? businessInbox(db, filter, service) : weddingInbox(db, filter);
  const { stage, matches, sources, request } = inbox;
  const selected = "service" in inbox ? inbox.service : "";
  const paused = sources.every(source => !source.enabled);
  const report = {
    checkedAt: new Date().toISOString(),
    sources: Object.fromEntries(sources.filter(source => source.enabled).map(source => [source.platform, "Unavailable"])),
    matches: [],
  };
  return (
    <>
      {business ? (
        <SectionHeader eyebrow="Leads" title="Business search"
          copy="Paid client projects, freelance contracts and RFPs from Facebook and the web. Local work is within 100 miles of Hickory, NC. Remote projects must be open to U.S. providers." />
      ) : (
        <SectionHeader eyebrow="Leads" title="Wedding videography"
          copy="Requests for video coverage at upcoming weddings within 100 miles of Hickory, NC. Photo and video packages qualify when the couple needs both." />
      )}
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
                <input type="hidden" name="kind" value={kind} />
                <input type="hidden" name="requestedAt" value={request.requested_at} />
                <button className="rounded-full border border-black/15 px-4 py-2 text-sm font-semibold hover:bg-black/5">
                  Cancel request
                </button>
              </form>
            ) : (
              <form action={requestSearchAction}>
                <input type="hidden" name="kind" value={kind} />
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
                <ChatRequest business={business} />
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
        <div className={business ? "grid gap-3 lg:grid-cols-2" : "grid gap-3 xl:grid-cols-3"}>
          {sources.map(source => <SourceCard key={source.platform} source={source} kind={kind} />)}
        </div>
        {sync === "invalid" ? <p role="alert" className="text-sm text-orange-800">Search results weren’t saved. Check the sources, links, project details, dates and distance, then try again.</p> :
          typeof sync === "string" && /^\d{1,2}$/.test(sync) ?
            <p role="status" className="text-sm text-[var(--forest)]">Search recorded. Added {sync} new {sync === "1" ? "request" : "requests"}.</p> : null}
      </section>
      <section className="min-w-0 rounded-2xl border border-black/[0.06] bg-white/90 p-5 shadow-[0_14px_36px_rgba(31,27,24,0.04)] sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-xl font-semibold">Requests <span className="text-[var(--muted)]">({matches.length})</span></h2>
          <nav className="flex flex-wrap gap-1 text-sm" aria-label="Request status">
            {stages.map(option => (
              <Link key={option} href={{ pathname: "/leads", query: { tab, stage: option, ...(selected ? { service: selected } : {}) } }} aria-current={stage === option ? "page" : undefined}
                className={`rounded-full px-3 py-2 font-semibold ${stage === option ? "bg-[var(--forest)] text-white" : "text-[var(--muted)] hover:bg-black/5"}`}>
                {option}
              </Link>
            ))}
          </nav>
        </div>
        {business && <ServiceFilter stage={stage} selected={selected} />}
        {matches.length === 0 && (
          <div className="mt-5 rounded-xl bg-[#fbf8f3] px-4 py-9 text-center">
            <h3 className="font-semibold">No {stage.toLowerCase()} requests</h3>
            <p className="mt-2 text-sm text-[var(--muted)]">{stage === "New"
              ? (selected ? "Try All services to see more leads." : "Verified posts will appear here with a link to the original request.")
              : "Change a request’s status to move it here."}</p>
          </div>
        )}
        {matches.map(match => (
          <article key={match.id} className="mt-5 grid gap-3 border-t border-black/10 pt-5 [overflow-wrap:anywhere]">
            {"company" in match ? <BusinessDetails lead={match} /> : (
              <>
                <p className="text-xs font-semibold uppercase tracking-widest text-[var(--muted)]">
                  {match.platform} · Posted {formatLeadDate(match.posted)}
                </p>
                <h3 className="text-xl font-semibold">{match.location} · {weddingLabel(match.wedding)}</h3>
                <p className="text-sm text-[var(--muted)]">{match.miles} mi from Hickory · {match.budget || "Budget unstated"}</p>
                <p className="max-w-3xl text-sm leading-6">{match.coverage}</p>
              </>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <LeadReply contacted={stage === "Contacted"} target={"wedding" in match ? {
                  platform: match.platform, location: match.location, wedding: match.wedding, url: match.url,
                } : {
                  platform: match.platform, location: match.location, url: match.url, service: match.service,
                  engagement: match.engagement, title: match.title, summary: match.summary,
                }} />
                <a className="text-sm font-semibold text-[var(--ink)] hover:underline"
                  href={match.url} target="_blank" rel="noopener noreferrer">
                  {match.platform === "Web" ? "View opportunity" : "View original post"} ↗
                </a>
              </div>
              <form action={updateMatchAction} className="flex flex-wrap items-center gap-2 text-sm">
                <input type="hidden" name="kind" value={kind} />
                <input type="hidden" name="id" value={match.id} />
                <select className="rounded-full border border-black/10 px-3 py-2" name="stage" aria-label={"Status for " + ("company" in match ? match.title : match.location)} defaultValue={stage}>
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
          <input type="hidden" name="kind" value={kind} />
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
