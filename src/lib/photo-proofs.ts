import sharp from "sharp";

export const MAX_PROOF_BYTES = 256 * 1024;

// The browser sends a small JPEG. Enforce the storage limit again here and
// strip metadata. Never save the input or a second, watermarked copy.
export async function encodeProof(input: Buffer) {
  const image = sharp(input, { limitInputPixels: 4096 * 4096 }).rotate();
  for (const [size, quality] of [[1280, 78], [1024, 70], [800, 62], [640, 48]]) {
    const proof = await image.clone()
      .resize(size, size, { fit: "inside", withoutEnlargement: true })
      .webp({ quality }).toBuffer();
    if (proof.length <= MAX_PROOF_BYTES) return proof;
  }
  throw new Error("Preview exceeds storage limit");
}

// SAM VISUAL as paths. A server with no system fonts can silently render
// an empty SVG text element, leaving every locked gallery without its mark.
const wordmark = [
  "M7 1.5C5 -1 0 -.3 .5 2.7C1 5.6 7 4.2 7 7.3C7 10.6 2 10.8 0 8.5", // S
  "M10 10L14 0L18 10M11.4 6.5H16.6", // A
  "M21 10V0L25.5 6L30 0V10", // M
  "M38 0L42 10L46 0", // V
  "M49 0V10", // I
  "M59 1.5C57 -1 52 -.3 52.5 2.7C53 5.6 59 4.2 59 7.3C59 10.6 54 10.8 52 8.5", // S
  "M62 0V6C62 11.3 70 11.3 70 6V0", // U
  "M73 10L77 0L81 10M74.4 6.5H79.6", // A
  "M84 0V10H91", // L
].join(" ");

export async function renderPhotoPreview(path: string | Buffer, locked: boolean, size: number) {
  const { data, info } = await sharp(path, Buffer.isBuffer(path) ? { limitInputPixels: 1280 * 1280 } : {}).rotate()
    .resize(size, size, { fit: "inside", withoutEnlargement: true })
    .removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const preview = sharp(data, { raw: { width, height, channels } });
  if (locked) {
    // Composite into the returned pixels so hiding the UI cannot remove it.
    const stamp = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <g transform="translate(${width/2} ${height/2}) rotate(-16) scale(${Math.min(width/160, height/60)}) translate(-45.5 -5)"
         fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path d="${wordmark}" stroke="black" stroke-opacity=".32" stroke-width="2.45"/>
        <path d="${wordmark}" stroke="white" stroke-opacity=".72" stroke-width="1.65"/>
      </g></svg>`);
    preview.composite([{ input: stamp }]);
  }
  return preview.jpeg({ quality: 80 }).toBuffer();
}
