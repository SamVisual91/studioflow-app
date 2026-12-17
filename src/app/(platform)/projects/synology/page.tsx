import { statfsSync } from "node:fs";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { getStorageRoot } from "@/lib/storage";
import { bridgeConfigured } from "@/lib/synology-bridge";
import { SynologySetup } from "@/components/synology-setup";

export default async function SynologyPage() {
  if ((await getCurrentUser())?.role !== "SUPER_ADMIN") notFound();
  const { bavail, bsize } = statfsSync(getStorageRoot());
  const free = bavail * bsize;
  return (
    <main className="mx-auto grid max-w-xl gap-6 px-6 py-16 text-stone-900">
      <Link className="text-sm underline" href="/projects">Back to projects</Link>
      <h1 className="text-3xl font-semibold">Synology gallery connection</h1>
      <p>The connector reads one dedicated gallery directory. Keep it running while clients browse.</p>
      <SynologySetup paired={bridgeConfigured()} />
      {free < 1048576 && <p role="alert" className="rounded-xl bg-amber-100 p-4">
        Website storage is critically low. Free space before linking albums or accepting payments.
      </p>}
      <p className="text-sm">Website storage available · {Math.floor(free / 1024).toLocaleString("en-US")} KiB. Live previews use no photo storage here. Album records and payments still need free database space.</p>
    </main>
  );
}
