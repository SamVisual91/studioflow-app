import sharp from "sharp";
import { lstat, readdir, realpath, readFile, writeFile, access } from "node:fs/promises";
import { constants } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { isAbsolute, join, relative, sep, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const supported = name => /\.(jpe?g|webp|png)$/i.test(name);
const safe = name => typeof name === "string" && name.length > 0 && name.length <= 160 &&
  name.trim() === name && !/^[.@#]|[\\/:\x00-\x1f]/.test(name);
const version = info => info.size + "-" + Math.trunc(info.mtimeMs);

async function child(parent, name, folder) {
  if (!safe(name)) throw new Error("Invalid name");
  const path = join(parent, name);
  const info = await lstat(path);
  if (info.isSymbolicLink() || !(folder ? info.isDirectory() : info.isFile())) throw new Error("Invalid type");
  const local = relative(parent, await realpath(path));
  if (!local || local === ".." || isAbsolute(local) || local.includes(sep)) throw new Error("Invalid path");
  return { path, info };
}

// A job can only name one child album and one image in that album. Never
// return file bytes, EXIF, directory listings outside an album or error details.
export async function handleJob(root, job) {
  const base = await realpath(root);
  if (job.kind === "test") {
    const { path } = await child(base, "Connector-Test", true);
    await readdir(path);
    return sharp({ create: { width: 640, height: 360, channels: 3, background: "#345870" } })
      .webp().toBuffer();
  }
  if (job.kind === "list") {
    const { path } = await child(base, job.folder, true);
    const names = (await readdir(path, { withFileTypes: true }))
      .filter(e => e.isFile() && !/^[.@#]/.test(e.name) && supported(e.name))
      .map(e => e.name).sort((a,b) => a.localeCompare(b, "en", { numeric: true }));
    if (names.length > 3000) throw new Error("Too many photos");
    const files = [];
    for (const name of names) {
      const { info } = await child(path, name, false);
      files.push({ name, version: version(info) });
    }
    return Buffer.from(JSON.stringify(files));
  }
  if (job.kind !== "preview") throw new Error("Unsupported task");
  const [folder, name, extra] = job.file.split("/");
  if (extra !== undefined || !supported(name)) throw new Error("Invalid image");
  const album = await child(base, folder, true);
  const { path, info } = await child(album.path, name, false);
  if (version(info) !== job.version) throw new Error("Photo changed");
  const proof = await sharp(path, { limitInputPixels: 120000000 }).rotate()
    .resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 76 }).toBuffer();
  if (proof.length > 1024 * 1024) throw new Error("Large proof");
  return proof;
}

export async function connectorKey(file) {
  try {
    await writeFile(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
  }
  const key = await readFile(file, "utf8");
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid pairing file");
  return key;
}

export async function connect(root, origin, key, signal) {
  sharp.cache(false);
  const endpoint = new URL("/api/synology/preview", origin);
  if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && endpoint.hostname === "127.0.0.1")) {
    throw new Error("Use HTTPS");
  }
  if (!key || key.length < 32 || !root || !isAbsolute(root)) throw new Error("Set the root and pairing key");
  await access(root, constants.R_OK | constants.X_OK);
  let online = false;
  const post = (suffix, body) => fetch(endpoint.href + suffix, {
    method: "POST", headers: { Authorization: "Bearer " + key }, body,
    redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(35000)]),
  });
  async function run() {
    let backoff = 1000;
    while (!signal.aborted) {
      try {
        const response = await post("");
        if (!response.ok) throw new Error("Connection unavailable");
        if (!online) console.log("Connected to StudioFlow.");
        online = true;
        backoff = 1000;
        if (response.status === 204) continue;
        const job = await response.json();
        let data;
        try {
          data = await handleJob(root, job);
        } catch {
          console.warn("Could not read album or photo. Check the folder name, permissions and file format.");
        }
        const result = await post("?id=" + encodeURIComponent(job.id), data);
        if (!result.ok && result.status !== 404) throw new Error("Could not deliver preview");
        backoff = 1000;
      } catch {
        if (signal.aborted) return;
        if (online || backoff === 1000) console.warn("Waiting for StudioFlow. Check deployment and pairing.");
        online = false;
        await delay(backoff, undefined, { signal }).catch(() => {});
        backoff = Math.min(30000, backoff * 2);
      }
    }
  }
  await Promise.all([run(), run()]);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const key = process.env.SYNOLOGY_PREVIEW_KEY || await connectorKey("/pairing/identity");
  console.log("StudioFlow pairing fingerprint:", createHash("sha256").update(key).digest("hex"));
  await connect(process.env.ALBUM_ROOT, process.env.STUDIOFLOW_URL || "https://www.samthao.com",
    key, new AbortController().signal);
}
