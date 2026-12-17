"use client";

import { useRef, useState, type FormEvent } from "react";
import NextImage from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { validOriginalLink } from "@/lib/gallery-photos";

async function makePreview(file: File) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1440 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error();
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(blob => blob ? resolve(blob) : reject(), "image/jpeg", 0.86)
    );
    return new File([jpeg], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    throw new Error("Could not create a preview. Try exporting this file as a JPEG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function storageSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function ProjectPhotoDeliverableUploader({
  projectId,
  clientName,
  returnPath,
  albumPrices,
  allowLive,
  bridgeReady,
}: {
  projectId: string;
  clientName: string;
  returnPath: string;
  albumPrices: Record<string, number>;
  allowLive: boolean;
  bridgeReady: boolean;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [method, setMethod] = useState("SYNOLOGY");
  const synology = method !== "UPLOAD";
  const live = method === "LIVE";
  const [scan, setScan] = useState<{ count: number; digest: string; sample: string } | null>(null);
  const [nasFolder, setNasFolder] = useState("");
  const [selection, setSelection] = useState<File[]>([]);
  const [stored, setStored] = useState("");
  const session = useRef({ ids: [] as string[], next: 0, bytes: 0 });
  const [error, setError] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [isPaid, setIsPaid] = useState(true);
  const [albumTitle, setAlbumTitle] = useState("Final Gallery");
  const existingPrice = albumPrices[albumTitle.trim() || "Final Gallery"];

  async function checkOrLink(form: HTMLFormElement) {
    const fields = new FormData(form);
    setError("");
    setStored("");
    setIsUploading(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/deliverables/synology`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: scan ? "link" : "check", folder: nasFolder, digest: scan?.digest,
          title: albumTitle, price: fields.get("albumPrice"), url: fields.get("albumDownloadUrl"),
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.count) {
        if (result?.rescan) setScan(null);
        throw new Error(result?.error || "Could not connect. Check your sign-in and try again.");
      }
      if (!scan) {
        setScan(result);
        setAlbumTitle(nasFolder.trim());
        return;
      }
      setStored(`${result.count} photos linked. Keep the connector online for client previews.`);
      setScan(null);
      setNasFolder("");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Check the Synology connector and try again.");
    } finally {
      setIsUploading(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = formRef.current;

    if (!form) {
      return;
    }

    if (live) return checkOrLink(form);
    const fileInput = form.elements.namedItem("file") as HTMLInputElement | null;
    const files = Array.from(fileInput?.files || []);

    if (files.length === 0) {
      setError("Choose at least one photo.");
      return;
    }

    const data = new FormData(form);
    data.delete("file");
    const folder = String(data.get("albumDownloadUrl") || "").trim();
    if (synology && !validOriginalLink(folder)) {
      setError("Enter an HTTPS share link for the original album on Synology.");
      return;
    }
    setError("");
    setStored("");
    setIsUploading(true);
    const batch = session.current;
    try {
      while (batch.next < files.length) {
        const i = batch.next;
        const file = files[i];
        setUploadProgress(`${synology ? "Creating preview" : "Uploading photo"} ${i+1} of ${files.length} · ${file.name}`);
        const upload = synology ? await makePreview(file) : file;
        data.set("file", upload);
        data.set("offset", String(i));
        data.set("uploadId", batch.ids[i]);
        const response = await fetch(`/api/projects/${projectId}/deliverables/photos`, {
          method: "POST",
          body: data,
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok || result.uploaded !== 1) {
          if (response.status === 401 || response.redirected) throw new Error("Sign in to StudioFlow again and retry.");
          throw new Error(result?.error || (response.status === 413
            ? "The server rejected the file size. Try a smaller JPEG or Synology previews."
            : "Upload interrupted. Retry to continue."));
        }
        batch.next++;
        batch.bytes += Number(result.storedBytes || 0);
      }

      setStored(`${files.length} uploaded · ${storageSize(batch.bytes)} stored on the website`);
      if (fileInput) fileInput.value = "";
      setSelection([]);
      router.replace(`${returnPath}?deliverableUploaded=1`);
      router.refresh();
    } catch (uploadError) {
      const message = uploadError instanceof Error ? uploadError.message : "Photo upload failed.";
      setError(`${files[batch.next]?.name}: ${message} ${batch.next} of ${files.length} saved. Retry to resume with the remaining photos.`);
      if (batch.next) router.refresh();
    } finally {
      setIsUploading(false);
      setUploadProgress("");
    }
  }

  return (
    <form
      className="grid min-w-0 self-start gap-4 rounded-[1.5rem] border border-black/[0.08] bg-[rgba(247,241,232,0.62)] p-5"
      encType="multipart/form-data"
      onSubmit={handleSubmit}
      ref={formRef}
    >
      <input name="projectId" type="hidden" value={projectId} />
      <details className="group min-w-0 [&_input]:min-w-0 [&_select]:min-w-0 [&_select]:w-full">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-black/[0.08] bg-white/85 text-[var(--forest)]">
              <svg aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
                <rect width="18" height="14" x="3" y="5" rx="2.5" />
                <circle cx="8.5" cy="10" r="1.75" />
                <path d="m21 15-4.5-4.5L9 18" />
              </svg>
            </span>
            <div>
              <p className="text-xs uppercase tracking-[0.24em] text-[var(--muted)]">Upload photo</p>
              <h3 className="mt-2 text-xl font-semibold">Client photo</h3>
            </div>
          </div>
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-black/[0.08] bg-white/80 text-[var(--muted)] transition group-open:rotate-180">
            <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
        </summary>
        <fieldset className="mt-4 grid min-w-0 gap-4 disabled:opacity-70" disabled={isUploading}>
          <label className="grid gap-2 text-sm font-semibold">
            Delivery method
            <select className="rounded-xl border border-black/[0.08] bg-white px-4 py-3" name="delivery"
              value={method} onChange={event => {
                setMethod(event.target.value);
                if (live || event.target.value === "LIVE") setAlbumTitle("Final Gallery");
                setScan(null);
                setStored("");
                setError("");
                setIsPaid(true);
                setSelection([]);
              }}>
              <option value="SYNOLOGY">Synology · upload previews</option>
              {allowLive && <option value="LIVE">Synology · live album previews</option>}
              <option value="UPLOAD">StudioFlow · individual photos or both</option>
            </select>
            <span className="text-xs font-normal leading-5 text-[var(--muted)]">
              {live ? "Clients browse watermarked previews here. Only the photo list is saved. Keep the connector running and use a separate folder for each paid album."
                : synology ? "Previews are made on this device. Only a compressed copy (up to 256 KB per photo) is stored on the website. Keep the original files on Synology."
                : "Store full-resolution originals on this website for individual downloads. Maximum 64 MB per photo."}
            </span>
          </label>
          {live ? (
            <div className="grid gap-3 rounded-2xl border border-black/10 bg-white/70 p-4">
              <Link href="/projects/synology" className="text-sm underline">
                {bridgeReady ? "Test Synology connection" : "Set up Synology connection"}
              </Link>
              <label className="grid gap-2 text-sm font-semibold">
                Album folder on Synology
                <input required className="rounded-xl border border-black/10 bg-white px-4 py-3"
                  maxLength={160} placeholder="e.g. Miller Wedding" value={nasFolder}
                  onChange={e => { setNasFolder(e.target.value); setScan(null); setError(""); setStored(""); }} />
              </label>
              <p className="text-xs leading-5 text-[var(--muted)]">Enter a folder name inside the connected directory. Up to 3,000 JPEG, PNG or WebP photos. Subfolders are excluded.</p>
              {scan && <>
                <NextImage unoptimized alt="First watermarked preview" width={420} height={280}
                  className="max-h-52 w-full rounded-xl bg-black/90 object-contain"
                  src={`data:image/jpeg;base64,${scan.sample}`} />
                <p className="text-sm font-semibold">{scan.count} photos found. Confirm this is the right album.</p>
                <label className="grid gap-2 text-sm font-semibold">New album name
                  <input required maxLength={120} className="rounded-xl border border-black/10 px-4 py-3"
                    value={albumTitle} onChange={e => setAlbumTitle(e.target.value)} />
                </label>
                <label className="grid gap-2 text-sm font-semibold">Original folder link after payment
                  <input name="albumDownloadUrl" type="url" required placeholder="https://…"
                    className="rounded-xl border border-black/10 px-4 py-3" />
                </label>
                <label className="grid gap-2 text-sm font-semibold">Whole album price ($)
                  <input name="albumPrice" type="number" min="0.01" step="0.01" max="999999.99" required
                    className="rounded-xl border border-black/10 px-4 py-3" />
                </label>
              </>}
            </div>
          ) : <>
          <label className="grid gap-2 text-sm font-semibold">
            Title
            <input
              className="rounded-xl border border-black/[0.08] bg-white px-4 py-3"
              defaultValue={`${clientName} Photo`}
              name="title"
            />
          </label>
          <div className="grid gap-3 rounded-[1.2rem] border border-black/[0.08] bg-white/70 p-4">
            <div>
              <p className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]">Album delivery</p>
              <p className="mt-1 text-xs leading-5 text-[var(--muted)]">
                Clients can enlarge watermarked previews. For paid albums, only a full-album purchase unlocks the folder. Use a separate Synology folder for each album.
              </p>
            </div>
            <label className="grid gap-2 text-sm font-semibold">
              Album name
              <input
                className="rounded-xl border border-black/[0.08] bg-white px-4 py-3"
                value={albumTitle}
                name="albumTitle"
                onChange={(event) => setAlbumTitle(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm font-semibold">
              Section
              <input
                className="rounded-xl border border-black/[0.08] bg-white px-4 py-3"
                name="albumSection"
                placeholder="Example: Ceremony, Reception, Portraits"
              />
            </label>
            <label className="grid gap-2 text-sm font-semibold">
              Synology folder link {synology ? "(required)" : "(optional for the full album)"}
              <input
                className="rounded-xl border border-black/[0.08] bg-white px-4 py-3"
                name="albumDownloadUrl"
                required={synology}
                placeholder="https://your-synology-folder-share-link"
                type="url"
              />
            </label>
          </div>
          <label className="grid gap-2 text-sm font-semibold">
            Caption
            <input
              className="rounded-xl border border-black/[0.08] bg-white px-4 py-3"
              name="caption"
              placeholder="Example: Preview image, final portrait, gallery cover"
            />
          </label>
          <div className="grid gap-4 rounded-[1.2rem] border border-black/[0.08] bg-white/70 p-4">
            <label className="grid gap-2 text-sm font-semibold">
              Photo access
              <select
                className="rounded-xl border border-black/[0.08] bg-white px-4 py-3"
                value={isPaid ? "PAID" : "FREE"}
                name="accessType"
                onChange={(event) => setIsPaid(event.target.value === "PAID")}
              >
                <option value="FREE">Free / already paid</option>
                <option value="PAID">Client must purchase</option>
              </select>
            </label>
            <fieldset className="grid min-w-0 gap-3 disabled:opacity-60" disabled={!isPaid}>
              {!synology ? <label className="grid gap-2 text-sm font-semibold">
                Price per photo ($)
                <input
                  className="min-w-0 rounded-xl border border-black/[0.08] bg-white px-4 py-3"
                  min="0"
                  max="999999.99"
                  name="price"
                  placeholder="0.00"
                  step="0.01"
                  type="number"
                />
              </label> : null}
              <label className="grid gap-2 text-sm font-semibold">
                Price for the whole album ($)
                <input
                  className="min-w-0 rounded-xl border border-black/[0.08] bg-white px-4 py-3"
                  min="0"
                  max="999999.99"
                  name="albumPrice"
                  required={synology && !existingPrice}
                  placeholder={existingPrice > 0 ? existingPrice.toFixed(2) : "0.00"}
                  step="0.01"
                  type="number"
                />
              </label>
            </fieldset>
            <p className="text-xs leading-5 text-[var(--muted)]">
              {isPaid
                ? synology ? "Sell the full folder. To price individual photos, choose StudioFlow above." : "Set either price or both. The album price covers every section."
                : "Clients will see unlocked photos immediately."}
              {isPaid && existingPrice > 0 ? ` Leave the album price blank to keep $${existingPrice.toFixed(2)}.` : null}
            </p>
          </div>
          <label className="grid gap-2 text-sm font-semibold">
            Photo files
            <input
              accept="image/*"
              key={method}
              className="rounded-xl border border-black/[0.08] bg-white px-4 py-3 text-sm"
              name="file"
              onChange={event => {
                const files = Array.from(event.target.files || []);
                session.current = { ids: files.map(() => crypto.randomUUID()), next: 0, bytes: 0 };
                setSelection(files);
                setError("");
                setStored("");
              }}
              multiple
              type="file"
            />
            <span className="text-xs font-normal leading-5 text-[var(--muted)]">
              {selection.length ? `${selection.length} selected · Website storage: ${synology ? "up to " + storageSize(selection.length * 256 * 1024) : storageSize(selection.reduce((total, f) => total + f.size, 0))}` : "Choose JPEG, PNG or WebP photos. Files upload one at a time."}
            </span>
          </label>
          </>}
        </fieldset>
        {stored ? <p role="status" className="text-sm font-semibold text-[var(--forest)]">{stored}</p> : null}
        {error ? (
          <div role="alert" className="rounded-xl border border-[rgba(207,114,79,0.24)] bg-[rgba(207,114,79,0.08)] px-4 py-3 text-sm text-[var(--accent)]">
            {error}
          </div>
        ) : null}
        {uploadProgress ? (
          <div className="rounded-xl border border-[rgba(47,125,92,0.18)] bg-[rgba(47,125,92,0.08)] px-4 py-3 text-sm text-[var(--forest)]">
            {uploadProgress}
          </div>
        ) : null}
        <button
          className="mt-4 w-full rounded-full bg-[var(--forest)] px-5 py-3 text-sm font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={isUploading || (live && !bridgeReady)}
        >
          {live ? (isUploading ? "Connecting…" : scan ? "Link paid album" : "Check folder")
            : isUploading ? "Uploading photos..." : synology ? "Upload previews" : "Upload photos"}
        </button>
      </details>
    </form>
  );
}
