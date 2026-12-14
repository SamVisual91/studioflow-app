"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireBackOfficeAccess } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  cancelWeddingSearch, ensureWeddingSearch, requestWeddingSearch,
  setMatchStage, setSourceEnabled, syncWeddingSearch,
} from "@/lib/wedding-search";

async function searchDb() {
  await requireBackOfficeAccess();
  const db = getDb();
  ensureWeddingSearch(db);
  return db;
}

export async function requestSearchAction() {
  const db = await searchDb();
  requestWeddingSearch(db);
  revalidatePath("/leads");
  redirect("/leads?tab=search");
}

export async function cancelSearchAction(form: FormData) {
  const db = await searchDb();
  cancelWeddingSearch(db, String(form.get("requestedAt")));
  revalidatePath("/leads");
}

export async function toggleSourceAction(form: FormData) {
  const db = await searchDb();
  setSourceEnabled(db, String(form.get("platform")), form.get("enabled") === "1");
  revalidatePath("/leads");
}

export async function updateMatchAction(form: FormData) {
  const db = await searchDb();
  setMatchStage(db, String(form.get("id")), String(form.get("stage")));
  revalidatePath("/leads");
}

export async function syncSearchAction(form: FormData) {
  const db = await searchDb();
  const added = syncWeddingSearch(db, String(form.get("results")));
  if (added === null) redirect("/leads?tab=search&sync=invalid");
  revalidatePath("/leads");
  redirect("/leads?tab=search&sync=" + added);
}
