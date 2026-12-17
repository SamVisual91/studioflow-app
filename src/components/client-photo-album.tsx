"use client";

import Image from "next/image";
import type { galleryPhoto } from "@/lib/gallery-photos";
import type { ReactNode } from "react";
import { useMemo, useRef, useState } from "react";
import {
  createPhotoAlbumCheckoutAction,
  deleteProjectDeliverableAction,
  updatePhotoAlbumCategoriesAction,
} from "@/app/actions";

type ClientPhoto = ReturnType<typeof galleryPhoto>;

function AlbumPreview({ src, title, large = false }: { src: string; title: string; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className="absolute inset-0 grid place-content-center gap-2 bg-neutral-900 px-3 text-center text-sm text-white">
        Preview unavailable
        {large
          ? <button type="button" className="underline" onClick={() => setFailed(false)}>Try again</button>
          : <span className="underline">Open to retry</span>}
      </span>
    );
  }
  return <Image unoptimized src={src} alt={title} fill className="object-contain"
    onError={() => setFailed(true)} />;
}

type ClientPhotoAlbumProps = {
  albumPrice: number;
  portalToken?: string;
  albumTitle: string;
  albumCover: string;
  downloadAllUrl: string;
  photos: ClientPhoto[];
  projectId: string;
  returnPath: string;
  canEdit: boolean;
  initialOpen?: boolean;
  showPurchaseActions?: boolean;
  previewActions?: ReactNode;
};

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

function downloadUrl(url: string) {
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.download = "";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function isPhotoUnlocked(photo: ClientPhoto) {
  return photo.accessType !== "PAID" || Boolean(photo.purchasedAt);
}

export function ClientPhotoAlbum({
  albumPrice,
  portalToken,
  albumTitle,
  albumCover,
  downloadAllUrl,
  photos,
  projectId,
  returnPath,
  canEdit,
  initialOpen = false,
  showPurchaseActions = true,
  previewActions,
}: ClientPhotoAlbumProps) {
  const [isOpen, setIsOpen] = useState(initialOpen);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeSection, setActiveSection] = useState("All");
  const [cart, setCart] = useState<string[]>([]);
  const [zoom, setZoom] = useState<number | null>(null);
  const viewer = useRef<HTMLDialogElement>(null);
  const cartPhotos = photos.filter(p => cart.includes(p.id) && !isPhotoUnlocked(p) && p.price > 0);
  const totalCents = cartPhotos.reduce((sum, p) => sum + Math.round(p.price * 100), 0);
  const unlockedPhotos = useMemo(() => photos.filter(p => p.downloadUrl && isPhotoUnlocked(p)), [photos]);
  const selectedPhotos = useMemo(
    () => unlockedPhotos.filter((photo) => selectedIds.includes(photo.id)),
    [selectedIds, unlockedPhotos]
  );
  const sections = Array.from(new Set(photos.map(p => p.section || "All")));
  const sectionNames = ["All", ...sections.filter(section => section !== "All")];
  const visiblePhotos = activeSection === "All" ? photos : photos.filter(photo => photo.section === activeSection);
  const currentPhoto = zoom === null ? null : visiblePhotos[zoom];
  const selectablePhotos = visiblePhotos.filter(p => canEdit || p.downloadUrl);
  const hasLockedPhotos = photos.some((photo) => !isPhotoUnlocked(photo));
  const offerAlbum = hasLockedPhotos && albumPrice > 0;

  const togglePhoto = (id: string) => {
    const photo = photos.find((item) => item.id === id);
    if (!photo || (!canEdit && !photo.downloadUrl)) {
      return;
    }

    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  };

  const selectVisible = () => {
    setSelectedIds(selectablePhotos.map((photo) => photo.id));
  };

  const clearSelection = () => {
    setSelectedIds([]);
  };

  const downloadSelected = () => {
    selectedPhotos.forEach((photo, index) => {
      window.setTimeout(() => downloadUrl(photo.downloadUrl), index * 150);
    });
  };

  const downloadAll = () => {
    if (!hasLockedPhotos && downloadAllUrl) {
      window.open(downloadAllUrl, "_blank", "noopener,noreferrer");
      return;
    }

    unlockedPhotos.forEach((photo, index) => {
      window.setTimeout(() => downloadUrl(photo.downloadUrl), index * 150);
    });
  };

  function toggleCart(id: string) {
    setCart(items => items.includes(id) ? items.filter(item => item !== id) : [...items, id]);
  }

  const albumReturnPath = `${returnPath}${returnPath.includes("?") ? "&" : "?"}openAlbum=${encodeURIComponent(albumTitle)}`;

  return (
    <>
      <article className="group relative h-full overflow-hidden rounded-[1.2rem] border border-white/10 bg-white/[0.06] transition hover:-translate-y-1 hover:bg-white/[0.09]">
        <div
          className="flex h-full w-full cursor-pointer flex-col text-left"
          onClick={() => setIsOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setIsOpen(true);
            }
          }}
          role="button"
          tabIndex={0}
        >
          <div
            className="aspect-video bg-cover bg-center transition duration-500 group-hover:scale-[1.03]"
            style={{ backgroundImage: `url(${albumCover})` }}
          />
          <div className="flex flex-1 flex-col p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-[0.22em] text-[rgba(134,239,172,0.8)]">
                  Photo album
                </p>
                <h5 className="mt-2 truncate text-base font-semibold text-white">{albumTitle}</h5>
              </div>
              {previewActions ? (
                <div
                  className="flex shrink-0 items-center gap-2"
                  onClick={(event) => event.stopPropagation()}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  {previewActions}
                </div>
              ) : null}
            </div>
            <p className="mt-2 text-sm leading-6 text-white/58">
              {photos.length} photo{photos.length === 1 ? "" : "s"} across {sections.length} categor
              {sections.length === 1 ? "y" : "ies"}.
            </p>
            {offerAlbum ? (
              <p className="mt-2 text-sm font-semibold text-white">Full album · {money.format(albumPrice)}</p>
            ) : null}
            <span className="mt-4 inline-flex rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#11100f] transition group-hover:bg-white/86">
              Open album
            </span>
          </div>
        </div>
      </article>

      {isOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/72 px-4 py-6 backdrop-blur-md">
          <section className="max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-[1.8rem] border border-white/12 bg-[#11100f] text-white shadow-[0_30px_100px_rgba(0,0,0,0.45)]">
            <div className="border-b border-white/10 bg-[#151312] p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs uppercase tracking-[0.28em] text-white/44">Photo album</p>
                  <h3 className="mt-2 text-3xl font-semibold">{albumTitle}</h3>
                  <p className="mt-2 text-sm text-white/52">
                    {visiblePhotos.length} of {photos.length} photos · Tap a photo to enlarge
                    {selectedIds.length > 0 ? ` · ${selectedIds.length} selected` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {canEdit || unlockedPhotos.length > 0 ? (
                    <>
                      <button
                        className="rounded-full border border-white/14 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-45"
                        disabled={selectablePhotos.length === 0}
                        onClick={selectVisible}
                        type="button"
                      >
                        Select visible
                      </button>
                      <button
                        className="rounded-full border border-white/14 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white transition hover:bg-white/10"
                        onClick={clearSelection}
                        type="button"
                      >
                        Clear
                      </button>
                    </>
                  ) : null}
                  {unlockedPhotos.length > 0 ? (
                    <button
                      className="rounded-full bg-white px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-[#11100f] transition hover:bg-white/86 disabled:cursor-not-allowed disabled:opacity-45"
                      disabled={selectedPhotos.length === 0}
                      onClick={downloadSelected}
                      type="button"
                    >
                      Download selected
                    </button>
                  ) : null}
                  {unlockedPhotos.length || (!hasLockedPhotos && downloadAllUrl) ? (
                    <button
                      className="rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                      onClick={downloadAll}
                      type="button"
                    >
                      {!hasLockedPhotos && downloadAllUrl ? "Open original folder" : "Download available"}
                    </button>
                  ) : null}
                  <button
                    className="rounded-full border border-white/14 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white transition hover:bg-white/10"
                    onClick={() => setIsOpen(false)}
                    type="button"
                  >
                    Close
                  </button>
                </div>
              </div>

              {offerAlbum ? (
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.05] p-4">
                  <div>
                    <p className="font-semibold">Full album · {money.format(albumPrice)}</p>
                    <p className="mt-1 text-sm text-white/65">Unlock all {photos.length} {photos.length === 1 ? "photo" : "photos"} across every section.</p>
                  </div>
                  {showPurchaseActions && portalToken ? (
                    <form action={createPhotoAlbumCheckoutAction}>
                      <input name="portalToken" type="hidden" value={portalToken} />
                      <input name="albumTitle" type="hidden" value={albumTitle} />
                      <input name="albumPrice" type="hidden" value={albumPrice} />
                      <button className="rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-semibold text-white transition hover:brightness-110">
                        Buy full album
                      </button>
                    </form>
                  ) : null}
                </div>
              ) : null}

              <div className="mt-5 flex flex-wrap gap-2">
                {sectionNames.map((section) => (
                  <button
                    className={`rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] transition ${
                      activeSection === section
                        ? "bg-white text-[#11100f]"
                        : "border border-white/14 text-white hover:bg-white/10"
                    }`}
                    key={section}
                    onClick={() => { setZoom(null); setActiveSection(section); }}
                    type="button"
                  >
                    {section}
                  </button>
                ))}
              </div>

              {canEdit ? (
                <form
                  action={updatePhotoAlbumCategoriesAction}
                  className="mt-5 grid gap-3 rounded-[1.2rem] border border-white/10 bg-white/[0.05] p-4 sm:grid-cols-[1fr_auto]"
                >
                  <input name="projectId" type="hidden" value={projectId} />
                  <input
                    name="returnPath"
                    type="hidden"
                    value={`${returnPath}${returnPath.includes("?") ? "&" : "?"}openAlbum=${encodeURIComponent(albumTitle)}`}
                  />
                  <input name="assignments" type="hidden" value={JSON.stringify(selectedIds)} />
                  <label className="grid gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-white/52">
                    Create or choose category for selected photos
                    <input
                      className="rounded-xl border border-white/10 bg-white px-4 py-3 text-sm font-semibold normal-case tracking-normal text-[#11100f]"
                      list={`album-categories-${albumTitle}`}
                      name="category"
                      placeholder="Example: Ceremony, Reception, Family"
                      required
                    />
                    <datalist id={`album-categories-${albumTitle}`}>
                      {sections.map(([section]) => (
                        <option key={section} value={section} />
                      ))}
                    </datalist>
                  </label>
                  <button
                    className="self-end rounded-full bg-[rgba(134,239,172,0.92)] px-4 py-3 text-xs font-black uppercase tracking-[0.14em] text-[#11100f] transition hover:bg-[rgba(134,239,172,0.78)] disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={selectedIds.length === 0}
                    type="submit"
                  >
                    Save category
                  </button>
                </form>
              ) : null}
            </div>

            {showPurchaseActions && portalToken && cartPhotos.length > 0 ? (
              <form className="sticky top-0 z-20 mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#24372e] p-4" action={createPhotoAlbumCheckoutAction}>
                <input name="portalToken" type="hidden" value={portalToken} />
                <input name="albumTitle" type="hidden" value={albumTitle} />
                <input name="checkout" type="hidden" value="selection" />
                <input name="totalCents" type="hidden" value={totalCents} />
                {cartPhotos.map(p => <input key={p.id} name="photoId" type="hidden" value={p.id} />)}
                <div aria-live="polite">
                  <p className="font-semibold">Cart · {cartPhotos.length} {cartPhotos.length === 1 ? "photo" : "photos"} · {money.format(totalCents / 100)}</p>
                  {offerAlbum && totalCents >= Math.round(albumPrice * 100) ? <p className="text-sm">Full album available above for {money.format(albumPrice)}.</p> : null}
                </div>
                <button type="button" className="text-sm underline" onClick={() => setCart([])}>Empty cart</button>
                <button className="rounded-full bg-white px-5 py-2 text-sm font-semibold text-black">Check out</button>
              </form>
            ) : null}
            <div className="p-5">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {visiblePhotos.map((photo, index) => {
                  const unlocked = isPhotoUnlocked(photo);
                  const isSelected = selectedIds.includes(photo.id) || cart.includes(photo.id);

                  return (
                    <article
                      key={photo.id}
                      className={`group relative overflow-hidden rounded-[1.2rem] border bg-white/[0.06] transition hover:-translate-y-1 hover:bg-white/[0.09] ${
                        isSelected
                          ? "border-[rgba(134,239,172,0.82)]"
                          : unlocked
                            ? "border-white/10"
                            : "border-[rgba(207,114,79,0.22)]"
                      }`}
                    >
                      {canEdit ? (
                        <form
                          action={deleteProjectDeliverableAction}
                          className="absolute left-3 top-3 z-10"
                          onClick={(event) => event.stopPropagation()}
                          onPointerDown={(event) => event.stopPropagation()}
                        >
                          <input name="projectId" type="hidden" value={projectId} />
                          <input name="deliverableId" type="hidden" value={photo.id} />
                          <input name="returnPath" type="hidden" value={albumReturnPath} />
                          <button
                            aria-label={`Delete ${photo.title}`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[rgba(207,114,79,0.32)] bg-[rgba(17,16,15,0.76)] text-white shadow-[0_10px_24px_rgba(0,0,0,0.28)] transition hover:bg-[rgba(207,114,79,0.18)]"
                            title="Delete photo"
                            type="submit"
                          >
                            <svg
                              aria-hidden="true"
                              className="h-4 w-4"
                              fill="none"
                              stroke="currentColor"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth="2"
                              viewBox="0 0 24 24"
                            >
                              <path d="M3 6h18" />
                              <path d="M8 6V4h8v2" />
                              <path d="M19 6l-1 14H6L5 6" />
                              <path d="M10 11v6" />
                              <path d="M14 11v6" />
                            </svg>
                          </button>
                        </form>
                      ) : null}
                      <button
                        aria-label={`Preview ${photo.title}`}
                        className="relative block aspect-[4/3] w-full cursor-zoom-in overflow-hidden bg-black/45"
                        onClick={() => { setZoom(index); viewer.current?.showModal(); }}
                        type="button"
                      >
                        <AlbumPreview src={photo.previewUrl} title={photo.title} />
                        {!unlocked || isSelected ? (
                          <span className="absolute right-3 top-3 rounded-full bg-black/75 px-3 py-1.5 text-xs font-semibold">
                            {cart.includes(photo.id) ? "In cart" : isSelected ? "Selected" : photo.price ? money.format(photo.price) : "Album only"}
                          </span>
                        ) : null}
                        <span className="absolute bottom-3 right-3 rounded-full bg-black/60 px-3 py-1.5 text-xs">Enlarge</span>
                      </button>
                      <div className="p-4">
                        <p className="text-xs uppercase tracking-[0.22em] text-[rgba(134,239,172,0.8)]">
                          {photo.section || "Gallery"}
                        </p>
                        <h5 className="mt-2 break-words text-base font-semibold text-white">{photo.title}</h5>
                        {photo.caption ? (
                          <p className="mt-2 text-sm leading-6 text-white/58">{photo.caption}</p>
                        ) : null}
                        {(canEdit || photo.downloadUrl) ? (
                          <label className="mt-3 flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={selectedIds.includes(photo.id)} onChange={() => togglePhoto(photo.id)} />
                            Select
                          </label>
                        ) : null}
                        {unlocked ? (
                          photo.downloadUrl ? (
                            <a className="mt-3 inline-flex text-sm font-semibold underline" href={photo.downloadUrl} target="_blank" rel="noopener noreferrer">
                              Download original
                            </a>
                          ) : (
                            <p className="mt-3 text-sm text-white/75">
                              {!hasLockedPhotos && downloadAllUrl ? "Available in the original folder." : "Originals are available with the whole album."}
                            </p>
                          )
                        ) : !photo.price ? (
                          <p className="mt-3 text-sm text-white/70">Available with the full album.</p>
                        ) : showPurchaseActions && portalToken ? (
                          <button type="button" aria-pressed={cart.includes(photo.id)} onClick={() => toggleCart(photo.id)}
                            className="mt-4 w-full rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white">
                            {cart.includes(photo.id) ? "Remove from cart" : `Add to cart · ${money.format(photo.price)}`}
                          </button>
                        ) : <p className="mt-3 text-sm">Client purchase required</p>}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          </section>
          <dialog ref={viewer} aria-label="Photo preview"
            className="m-auto w-[96vw] max-w-5xl rounded-2xl bg-[#11100f] p-4 text-white backdrop:bg-black/90"
            onClose={() => setZoom(null)}
            onKeyDown={event => {
              if (zoom === null) return;
              if (event.key === "ArrowRight") setZoom((zoom + 1) % visiblePhotos.length);
              if (event.key === "ArrowLeft") setZoom((zoom + visiblePhotos.length - 1) % visiblePhotos.length);
            }}>
            {currentPhoto && zoom !== null ? (
              <>
                <div className="flex items-center justify-between gap-3 pb-3">
                  <span className="truncate">{currentPhoto.title} · {zoom + 1} / {visiblePhotos.length}</span>
                  <button type="button" className="px-3 py-1" onClick={() => viewer.current?.close()}>Close preview</button>
                </div>
                <div className="relative h-[min(68dvh,850px)]">
                  <AlbumPreview large key={currentPhoto.id} title={currentPhoto.title} src={currentPhoto.previewUrl + "&large=1"} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 text-sm">
                  <button type="button" onClick={() => setZoom((zoom + visiblePhotos.length - 1) % visiblePhotos.length)}>‹ Previous</button>
                  {showPurchaseActions && portalToken && !isPhotoUnlocked(currentPhoto) && currentPhoto.price > 0 ? (
                    <button type="button" className="rounded-full bg-white px-4 py-2 font-semibold text-black" onClick={() => toggleCart(currentPhoto.id)}>
                      {cart.includes(currentPhoto.id) ? "Remove from cart" : `Add to cart · ${money.format(currentPhoto.price)}`}
                    </button>
                  ) : null}
                  <button type="button" onClick={() => setZoom((zoom + 1) % visiblePhotos.length)}>Next ›</button>
                </div>
              </>
            ) : null}
          </dialog>
        </div>
      ) : null}
    </>
  );
}
