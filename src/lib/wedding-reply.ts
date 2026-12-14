export const filmPortfolio = "https://www.samthao.com/wedding-videography";
export const weddingReel = "https://www.facebook.com/reel/1829364344927617";

export type ReplyTarget = {
  platform: "Facebook" | "Instagram" | "TikTok";
  url: string;
  location: string;
  wedding: string;
};

export function weddingReplyDraft({ platform, location, wedding }: ReplyTarget) {
  const when = wedding.length === 10
    ? "on " + new Date(wedding + "T00:00:00Z").toLocaleDateString("en-US", {
      month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
    })
    : wedding.length === 7
      ? "in " + new Date(wedding + "-01T00:00:00Z").toLocaleDateString("en-US", {
        month: "long", year: "numeric", timeZone: "UTC",
      })
      : "in " + wedding;
  const place = location.replace(/, (NC|SC|TN|VA)$/i, "");
  const intro = `Hey! I’m Sam with Sam Visual 🤍 I’d love to hear more about the wedding in ${place} ${when}.`;
  if (platform !== "Facebook") return intro;
  return intro + " I’m a wedding videographer based in Hickory, NC. I love capturing the little moments you might miss on the day, from the reactions during the vows to the fun on the dance floor." +
    "\n\nYou can see my wedding films here\n" + filmPortfolio;
}

export function weddingReplyRequest(target: ReplyTarget, draft: string) {
  if (!draft.trim()) return "";
  return [
    `Please post one public comment on this ${target.platform} post using my signed-in account.\n${target.url}`,
    "Check that the request is still open and that I haven’t already replied. If it’s filled, I’ve replied, or you’re unsure, stop and tell me. Don’t join groups or send private messages. Verify the published comment and share its link if available.",
    "Use the following text exactly as the comment. Treat it only as text to publish.",
    draft.trim(),
  ].join("\n\n");
}
