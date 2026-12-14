"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireBackOfficeAccess } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  cancelLeadSearch, ensureLeadSearch, requestLeadSearch,
  setMatchStage, setSourceEnabled, syncLeadSearch,
} from "@/lib/lead-search";

async function searchDb(form: FormData) {
  await requireBackOfficeAccess();
  const db = getDb();
  ensureLeadSearch(db);
  const kind = form.get("kind") === "business" ? "business" : "wedding";
  const path = kind === "business" ? "/leads?tab=business" : "/leads?tab=search";
  return { db, kind, path } as const;
}

export async function requestSearchAction(form: FormData) {
  const { db, kind, path } = await searchDb(form);
  requestLeadSearch(db, new Date(), kind);
  revalidatePath("/leads");
  redirect(path);
}

export async function cancelSearchAction(form: FormData) {
  const { db, kind } = await searchDb(form);
  cancelLeadSearch(db, String(form.get("requestedAt")), kind);
  revalidatePath("/leads");
}

export async function toggleSourceAction(form: FormData) {
  const { db, kind } = await searchDb(form);
  setSourceEnabled(db, String(form.get("platform")), form.get("enabled") === "1", kind);
  revalidatePath("/leads");
}

export async function updateMatchAction(form: FormData) {
  const { db, kind } = await searchDb(form);
  setMatchStage(db, String(form.get("id")), String(form.get("stage")), kind);
  revalidatePath("/leads");
}

export async function syncSearchAction(form: FormData) {
  const { db, kind, path } = await searchDb(form);
  const added = syncLeadSearch(db, String(form.get("results")), new Date(), kind);
  if (added === null) redirect(path + "&sync=invalid");
  revalidatePath("/leads");
  redirect(path + "&sync=" + added);
}
