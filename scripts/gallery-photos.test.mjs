import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempDisposableSync, readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { galleryFolder, galleryPhoto, photoSelection } from "../src/lib/gallery-photos.ts";
import { MAX_PROOF_BYTES } from "../src/lib/photo-proofs.ts";

test("cart totals use stored prices and reject duplicates, album-only photos and other albums", () => {
  const photos = [{id:"a",price:3.12}, {id:"b",price:2.99}, {id:"c",price:0}];
  assert.equal(photoSelection(photos, ["a","b"]).cents, 611);
  for (const ids of [[], ["a","a"], ["a","c"], ["missing"]]) {
    assert.equal(photoSelection(photos, ids), null);
  }
});

test("the folder stays hidden for individual purchases even when all photos are bought", () => {
  const photo = { access_type: "PAID", album_download_url: "https://example.com/folder" };
  const individual = { ...photo, purchased_at: "paid" };
  const album = { ...individual, album_purchase: "paid" };
  assert.equal(galleryFolder([individual]), "");
  assert.equal(galleryFolder([album, photo]), "");
  assert.equal(galleryFolder([album, individual]), photo.album_download_url);
  assert.equal(galleryFolder([{ ...photo, access_type: "FREE" }]), photo.album_download_url);
});

test("local gallery uploads, preview permissions and checkout fulfillment", async t => {
  // Real SQLite, filesystem, route handlers and payment reconciliation in an isolated directory.
  const cwd = process.cwd();
  const temp = mkdtempDisposableSync(join(tmpdir(), "studioflow-photos-"));
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@/lib/auth") return {
        shortCircuit: true, url: "data:text/javascript,export function getCurrentUser(){return globalThis.testPhotoUser}"
      };
      if (specifier === "next/server") return next("next/server.js", context);
      if (specifier.startsWith("@/")) return next(new URL("../src/" + specifier.slice(2) + ".ts", import.meta.url).href, context);
      return next(specifier, context);
    }
  });
  process.chdir(temp.path);
  t.after(() => {
    globalThis.db?.close();
    delete globalThis.db;
    delete globalThis.initialized;
    delete globalThis.testPhotoUser;
    hooks.deregister();
    process.chdir(cwd);
    temp.remove();
  });
  const { GET, POST } = await import("../src/app/api/projects/[id]/deliverables/photos/route.ts");
  const { getDb } = await import("../src/lib/db.ts");
  const { markPhotoAlbumPaid } = await import("../src/lib/deliverables.ts");
  const db = getDb();
  const id = "project-001";
  db.prepare("UPDATE projects SET public_portal_token = 'portal' WHERE id = ?").run(id);
  const ctx = { params: Promise.resolve({ id }) };
  const origin = "http://localhost";
  const folder = "https://example.com/private-album";
  const image = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: "#789abc" } }).jpeg().toBuffer();
  const original = Buffer.concat([image, Buffer.alloc(11 * 1024 * 1024)]);
  const post = async (delivery, file, fields = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({
      projectId: id, delivery, title:"Portrait", accessType:"PAID", albumTitle: delivery,
      albumDownloadUrl: folder, albumPrice: "60", uploadId: randomUUID(), ...fields
    })) form.set(key, value);
    form.set("file", new Blob([file], {type:"image/jpeg"}), "portrait.jpg");
    return POST(new Request(origin, {method:"POST", body:form}), ctx);
  };
  const get = url => GET(new Request(origin + url), ctx);
  const row = key => db.prepare("SELECT * FROM project_deliverables WHERE id = ?").get(key);
  assert.equal((await post("SYNOLOGY", image)).status, 401);
  globalThis.testPhotoUser = {id:"staff"};
  assert.equal((await post("SYNOLOGY", image, {price: "12"})).status, 400);
  assert.equal((await post("SYNOLOGY", image, {albumDownloadUrl: ""})).status, 400);
  assert.equal((await post("UPLOAD", Buffer.from("bad"))).status, 400);
  const [proof, first, second] = [randomUUID(),randomUUID(),randomUUID()];
  const result = await post("SYNOLOGY", image, {uploadId:proof});
  assert.equal(result.status, 200);
  assert.ok((await result.json()).storedBytes <= MAX_PROOF_BYTES);
  const stored = readFileSync(join("data",row(proof).file_path));
  assert.equal((await sharp(stored).metadata()).width,1280);
  for (const key of [first, first, second]) {
    assert.equal((await post("UPLOAD", original, {uploadId:key, price:"12"})).status, 200);
  }
  assert.equal(readdirSync("data/gallery-photos").length,3);
  globalThis.testPhotoUser = null;
  const view = key => galleryPhoto(row(key), id, "portal");
  const locked = view(first);
  assert.equal(locked.downloadUrl,"");
  assert.ok(!JSON.stringify(locked).includes(folder));
  assert.ok(!JSON.stringify(locked).includes(row(first).file_path));
  assert.equal((await get(locked.previewUrl.replace("portal=portal","portal=other"))).status,404);
  assert.equal((await get(locked.previewUrl+"&original=1&unlocked=1")).status,404);
  const before = await get(locked.previewUrl+"&large=1");
  assert.equal(before.status,200);
  const preview = Buffer.from(await before.arrayBuffer());
  assert.equal((await sharp(preview).metadata()).width,1280);
  function pay(scope, ids, cents) {
    const session = {id:randomUUID(), metadata:{projectId:id,productType:"photo-album",scope}, mode:"payment",
      payment_status:"paid", currency:"usd", amount_total:cents};
    db.prepare("INSERT INTO photo_album_checkouts (session_id,project_id,album_title,amount_cents,photo_ids,scope) VALUES (?,?,?,?,?,?)")
      .run(session.id,id,scope,cents,JSON.stringify(ids),scope);
    assert.equal(markPhotoAlbumPaid({...session,amount_total:1}),false);
    assert.equal(markPhotoAlbumPaid(session),true);
    assert.equal(markPhotoAlbumPaid(session),true);
  }
  pay("selection",[first],1200);
  assert.deepEqual(Buffer.from(await (await get(view(first).downloadUrl)).arrayBuffer()), original);
  assert.equal(view(second).downloadUrl,"");
  const after = Buffer.from(await (await get(view(first).previewUrl+"&large=1")).arrayBuffer());
  assert.ok(!preview.equals(after), "the visible watermark is removed after purchase");
  pay("album",[proof],6000);
  assert.ok(view(proof).purchasedAt);
  assert.equal(view(proof).downloadUrl,"");
  assert.equal((await get(view(proof).previewUrl+"&original=1")).status,404);
});
