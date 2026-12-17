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

export async function renderPhotoPreview(path: string | Buffer, locked: boolean, size: number) {
  const { data, info } = await sharp(path, Buffer.isBuffer(path) ? { limitInputPixels: 1280 * 1280 } : {}).rotate()
    .resize(size, size, { fit: "inside", withoutEnlargement: true })
    .removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const preview = sharp(data, { raw: { width, height, channels } });
  if (locked) {
    // Composite into the returned pixels so hiding the UI cannot remove it.
    const stamp = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <g transform="translate(${width/2} ${height/2}) rotate(-16)" text-anchor="middle"
         font-family="sans-serif" font-weight="bold" font-size="${Math.min(width/13, height/5)}"
         fill="white" fill-opacity=".53" stroke="black" stroke-opacity=".25" stroke-width="1">
        <text y=".35em">SAM VISUAL</text>
      </g></svg>`);
    preview.composite([{ input: stamp }]);
  }
  return preview.jpeg({ quality: 80 }).toBuffer();
}
