// Only the returned fields are passed to the interactive client gallery.
export function galleryPhoto(photo: Record<string, unknown>, projectId: string, portalToken?: string) {
  const id = String(photo.id);
  const accessType = photo.access_type === "PAID" ? "PAID" as const : "FREE" as const;
  const purchasedAt = String(photo.purchased_at || "");
  const locked = accessType === "PAID" && !purchasedAt;
  const synology = photo.source_type === "SYNOLOGY";
  const params = new URLSearchParams({ preview: id });
  if (portalToken) params.set("portal", portalToken);
  if (!locked) params.set("unlocked", "1");
  const previewUrl = `/api/projects/${encodeURIComponent(projectId)}/deliverables/photos?${params}`;
  return {
    id,
    title: String(photo.title),
    caption: String(photo.caption || ""),
    section: String(photo.album_section || "All"),
    accessType,
    purchasedAt,
    price: Number(photo.price || 0),
    previewUrl,
    downloadUrl: locked || synology ? "" : `${previewUrl}&original=1`,
  };
}

export function galleryFolder(photos: Record<string, unknown>[]) {
  const paid = photos.filter(photo => photo.access_type === "PAID");
  // Buying the last individual photo must never grant the entire external folder.
  if (paid.some(photo => !photo.purchased_at) || (paid.length && !paid.some(photo => photo.album_purchase))) {
    return "";
  }
  return String(photos.find(photo => photo.album_download_url)?.album_download_url || "");
}

export function photoSelection(
  available: { id: string; price: number | null }[],
  selected: string[]
) {
  const ids = new Set(selected);
  if (!ids.size || ids.size !== selected.length) return null;
  const photos = available.filter(photo => ids.has(photo.id));
  if (photos.length !== ids.size || photos.some(photo => !photo.price || photo.price <= 0)) return null;
  const cents = photos.reduce((total, photo) => total + Math.round(Number(photo.price) * 100), 0);
  return Number.isSafeInteger(cents) && cents > 0 && cents <= 99999999 ? { photos, cents } : null;
}

export function isGalleryFile(path: string) {
  return /^gallery-photos\/[a-f0-9-]{36}\.(webp|jpg|png|gif|avif)$/.test(path);
}

export function validOriginalLink(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}
