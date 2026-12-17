import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { closeSync, fsyncSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getStorageRoot } from "@/lib/storage";

type Job = { kind: "test" } | { kind: "list"; folder: string } | { kind: "preview"; file: string; version: string };
type Pending = {
  job: Job;
  sent: boolean;
  finish: (data: Buffer | null) => void;
};

// StudioFlow runs one Node process alongside SQLite. Both route bundles need the
// same short-lived queue. Nothing in the queue is persisted or contains a share URL.
const globals = globalThis as typeof globalThis & { galleryBridge?: {
  jobs: Map<string, Pending>;
  waiters: Set<() => void>;
  lastSeen: number;
} };
const state = globals.galleryBridge ??= {
  jobs: new Map<string, Pending>(), waiters: new Set<() => void>(), lastSeen: 0,
};

const pairingFile = join(getStorageRoot(), "synology-pairing.sha256");
const digest = (key: string) => createHash("sha256").update(key).digest();

function fingerprint() {
  const key = process.env.SYNOLOGY_PREVIEW_KEY;
  if (key && key.length >= 32) return digest(key);
  try {
    const saved = readFileSync(pairingFile, "utf8");
    if (/^[a-f0-9]{64}$/.test(saved)) return Buffer.from(saved, "hex");
  } catch { /* No paired NAS on this installation. */ }
}

export function bridgeConfigured() {
  return !!fingerprint();
}

export function pairBridge(value: string) {
  if (bridgeConfigured() || !/^[a-f0-9]{64}$/.test(value)) return false;
  const fd = openSync(pairingFile, "wx", 0o600);
  try {
    writeFileSync(fd, value);
    fsyncSync(fd);
  } catch (error) {
    // A full volume can leave an empty file that blocks all future attempts.
    unlinkSync(pairingFile);
    throw error;
  } finally {
    closeSync(fd);
  }
  return true;
}

export function bridgeAuthorized(request: Request) {
  const auth = request.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ") || auth.length < 39) return false;
  const expected = fingerprint();
  return !!expected && timingSafeEqual(digest(auth.slice(7)), expected);
}

export async function pollBridge(signal: AbortSignal) {
  state.lastSeen = Date.now();
  const take = () => {
    for (const [id, entry] of state.jobs) {
      if (!entry.sent) {
        entry.sent = true;
        return { id, ...entry.job };
      }
    }
  };
  const job = take();
  if (job) return job;
  if (signal.aborted || state.waiters.size >= 8) return null;
  await new Promise<void>(resolve => {
    function wake() {
      clearTimeout(timer);
      signal.removeEventListener("abort", wake);
      state.waiters.delete(wake);
      resolve();
    }
    const timer = setTimeout(wake, 20000);
    state.waiters.add(wake);
    signal.addEventListener("abort", wake, { once: true });
  });
  return signal.aborted ? null : take();
}

export function finishBridgeJob(id: string, data: Buffer | null) {
  const entry = state.jobs.get(id);
  if (!entry?.sent) return false;
  entry.finish(data);
  return true;
}

export function requestFromNas(job: Job) {
  if (!bridgeConfigured() || Date.now() - state.lastSeen > 30000 || state.jobs.size >= 96) {
    throw new Error("Bridge unavailable");
  }
  return new Promise<Buffer>((resolve, reject) => {
    const id = randomUUID();
    const finish = (data: Buffer | null) => {
      clearTimeout(timer);
      state.jobs.delete(id);
      if (data?.length) resolve(data);
      else reject(new Error("Synology preview unavailable"));
    };
    const timer = setTimeout(() => finish(null), 30000);
    state.jobs.set(id, { job, sent: false, finish });
    state.waiters.values().next().value?.();
  });
}

export const livePrefix = "synology-preview:";
export const albumFolder = (name: string) =>
  name.length > 0 && name.length <= 160 && !/^[.@#]|[\\/:\x00-\x1f]/.test(name) && name === name.trim();

export async function listNasPhotos(folder: string) {
  if (!albumFolder(folder)) throw new Error("Invalid folder");
  const files: {name:string; version:string}[] = JSON.parse(
    (await requestFromNas({ kind: "list", folder })).toString("utf8")
  );
  if (!Array.isArray(files) || files.length > 3000 || files.some(f =>
    typeof f?.name !== "string" || !albumFolder(f.name) || !/\.(jpe?g|png|webp)$/i.test(f.name) ||
    typeof f.version !== "string" || !/^\d+-\d+$/.test(f.version)
  ) || new Set(files.map(f => f.name)).size !== files.length) {
    throw new Error("Invalid photo list");
  }
  return files.map(({ name, version }) => ({
    name, path: livePrefix + version + ":" + folder + "/" + name,
  }));
}

export async function getNasProof(path: string) {
  const [prefix, version, file, extra] = path.split(":");
  if (prefix + ":" !== livePrefix || !/^\d+-\d+$/.test(version) || extra !== undefined ||
      file?.split("/").length !== 2 || !file.split("/").every(albumFolder)) throw new Error("Invalid photo");
  return requestFromNas({ kind: "preview", file, version });
}
