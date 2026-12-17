import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { connect, connectorKey, handleJob } from "../synology/connector.mjs";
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

  await t.test("Synology connector serves a paid album through the private gallery without storing image files", async t => {
    const relay = await import("../src/app/api/synology/preview/route.ts");
    const link = await import("../src/app/api/projects/[id]/deliverables/synology/route.ts");
    const setup = await import("../src/app/api/synology/setup/route.ts");
    const identity = join(temp.path, "identity");
    const key = await connectorKey(identity);
    assert.equal(await connectorKey(identity), key);
    const fingerprint = createHash("sha256").update(key).digest("hex");
    const configure = (action, code = fingerprint) => setup.POST(new Request(origin, {
      method: "POST", headers: {"content-type":"application/json"},
      body: JSON.stringify({action, fingerprint:code})
    }));
    const old = process.env.SYNOLOGY_PREVIEW_KEY;
    delete process.env.SYNOLOGY_PREVIEW_KEY;
    t.after(() => {
      if (old === undefined) delete process.env.SYNOLOGY_PREVIEW_KEY;
      else process.env.SYNOLOGY_PREVIEW_KEY = old;
    });
    const config = {folder:"Studio test", title:"Live album", price:"49", url:folder};
    const submit = (fields = {}) => link.POST(new Request(origin, {
      method:"POST", headers:{"content-type":"application/json"},
      body: JSON.stringify({...config,action:"check",...fields})
    }), ctx);
    assert.equal((await submit()).status,403);
    assert.equal((await configure("pair")).status,403);
    globalThis.testPhotoUser = {role:"SUPER_ADMIN"};
    assert.equal((await configure("pair", "bad")).status,400);
    assert.equal((await configure("pair")).status,200);
    assert.equal((await configure("pair")).status,409);
    assert.equal((await relay.POST(new Request(origin, { headers: {authorization:"Bearer " + fingerprint} }))).status,401);
    assert.equal((await submit({folder:"../outside"})).status,400);
    assert.equal((await submit()).status,503);
    assert.equal((await relay.POST(new Request(origin))).status,401);
    const root = join(temp.path, "nas");
    const dir = join(root, config.folder);
    mkdirSync(dir, {recursive:true});
    mkdirSync(join(root,"Connector-Test"));
    for (const name of ["image10.jpg","image2.jpg",".hidden.jpg","notes.txt"]) writeFileSync(join(dir,name),image);
    await assert.rejects(handleJob(root, {kind:"list",folder:".."}));
    await assert.rejects(handleJob(root, {kind:"preview",file:"../private.jpg",version:"1-2"}));

    const ready = Promise.withResolvers();
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const abort = new AbortController();
      res.on("close", () => abort.abort());
      const result = relay.POST(new Request(origin+req.url,{
        method:"POST",headers:req.headers,body:Buffer.concat(chunks),signal:abort.signal
      }));
      ready.resolve();
      const response = await result;
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    });
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    const stop = new AbortController();
    const worker = connect(root, "http://127.0.0.1:"+server.address().port, key, stop.signal);
    t.after(async () => {
      stop.abort();
      server.close();
      server.closeAllConnections();
      await worker;
    });
    await ready.promise;
    const sample = await configure("test");
    assert.equal(sample.status,200);
    const testImage = sharp(Buffer.from((await sample.json()).sample,"base64"));
    const { channels } = await testImage.stats();
    assert.ok(channels.every(c => c.max - c.min > 70), "the flat test image must visibly show the watermark");
    const scan = await (await submit()).json();
    assert.equal(scan.count,2);
    assert.equal((await sharp(Buffer.from(scan.sample,"base64")).metadata()).width,420);
    assert.equal((await submit({action:"link",digest:"changed"})).status,409);
    const publish = () => submit({action:"link",digest:scan.digest});
    assert.equal((await publish()).status,200);
    assert.equal((await publish()).status,409);
    const rows = db.prepare("SELECT * FROM project_deliverables WHERE album_title=?").all(config.title);
    assert.deepEqual(rows.map(r=>r.title),["image2.jpg","image10.jpg"]);
    assert.equal(galleryFolder(rows),"");
    globalThis.testPhotoUser = null;
    const url = view(rows[0].id).previewUrl;
    assert.equal((await get(url.replace("portal=portal","portal=x"))).status,404);
    assert.equal((await get(url+"&original=1")).status,404);
    const marked = Buffer.from(await (await get(url)).arrayBuffer());
    assert.equal((await sharp(marked).metadata()).width,640);
    pay("album",rows.map(r=>r.id),4900);
    assert.ok(!marked.equals(Buffer.from(await (await get(url)).arrayBuffer())));
    assert.equal((await get(url+"&original=1")).status,404);
    assert.equal(galleryFolder(rows.map(r=>({...row(r.id),album_purchase:"paid"}))),folder);
    writeFileSync(join(dir,"image2.jpg"),Buffer.from("changed"));
    assert.equal((await get(url)).status,503);
    assert.equal(readdirSync("data/gallery-photos").length,3);
  });
});
