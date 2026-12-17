# Live Synology previews for StudioFlow

Clients review a paid album in the existing client portal. A small connector on the NAS or on a Windows computer reads a dedicated gallery folder. It polls StudioFlow over outbound HTTPS and sends a file list and resized WebP previews when requested. StudioFlow adds the watermark for unpaid photos and shows the original folder link only after full-album payment. The connector never serves original files, modifies your library or needs an administrator password. Keep it running while clients browse.

## Before connecting

1. Restore some free space for the StudioFlow database. A full disk can prevent new albums, payments and other changes from being recorded. No preview image files are added to Railway's volume in this mode. Database records, network traffic and processing still use resources.
2. Make a dedicated directory for published galleries. Give the connector read-only access. Each client album should be one subfolder, for example `StudioFlow/Miller Wedding`. Put finished JPEG, PNG or WebP photos directly in that folder. Keep private work, RAW files and unrelated folders outside this directory. Avoid shortcuts and symlinks. Use at most 3,000 photos per album and file and folder names up to 160 characters.
3. Create an empty `Connector-Test` subfolder inside the dedicated gallery directory. The connection test checks read access and generates a sample in memory.
4. Deploy this version of StudioFlow with one Node process and one replica. The preview queue lives in that process. Do not expose a port on the NAS. QuickConnect or a File Station/Drive sharing link can still deliver the originals after payment.

## Option A · NAS using Container Manager

- Copy the contents of this directory into a private project folder on the NAS, separate from your photos. The default gallery directory is `/volume1/docker/StudioFlow-Galleries`. To change it, set `GALLERY_PATH` in the project's `.env` file. For a remote build, use `build: { context: "https://www.samthao.com/studioflow-preview-v1.tar", dockerfile: /Dockerfile }` so Container Manager resolves the Dockerfile inside the archive. This archive contains only Dockerfile and connector.mjs. Create a new version when either changes with `tar --format=ustar -cf public/studioflow-preview-v2.tar -C synology Dockerfile connector.mjs`.

- In Container Manager, create a Project using this project folder and the supplied compose.yaml. Build and start the project. The container runs as the Node user (UID 1000). If the NAS denies access, set the service's Compose `user` to the UID and GID of a dedicated account with read access to the gallery folder. Keep the bind mount read-only.
- Copy the pairing fingerprint from the container log to the super admin page `/projects/synology`. Select **Pair NAS**, wait 30 seconds and choose **Test connection**. The private key stays in the pairing volume. Keep that volume across updates. To replace a lost key, stop the old connector, remove only `data/synology-pairing.sha256` on the website and pair the new connector. No DSM port forwarding, public WebDAV or sign-in details are needed.

## Option B · Windows computer with access to the NAS

Use this checkout with Node 24 and its npm dependencies installed. Create a private `synology/.env` file on this computer. Use a mapped drive or an absolute UNC path the current Windows account can read. Generate a private key with `node -p "require('node:crypto').randomBytes(32).toString('hex')"` and set it below. Use the logged fingerprint to pair as above. An existing server environment variable `SYNOLOGY_PREVIEW_KEY` takes priority over pairing.

```dotenv
ALBUM_ROOT=Z:\StudioFlow
SYNOLOGY_PREVIEW_KEY=replace-with-your-random-key
```

From the studioflow-app folder run `node --env-file=synology/.env synology/connector.mjs`. Keep the window open, computer awake and share connected. Stop with Ctrl+C. This computer must have local file access to the NAS. A browser sharing link alone cannot supply the files.

## Link a gallery

1. As a super admin, open the project’s gallery builder, expand **Upload photo** and choose **Synology · live album previews**.
2. Enter only the album folder name, such as `Miller Wedding`. Choose **Check folder**. The check shows a watermarked sample and count without publishing anything.
3. Verify client, sample and photo count. Enter a new album title, price and an HTTPS share link for that exact original album. Grant download access only to the intended folder. The link is separate from the connector and cannot be automatically matched to the previews. Anyone who receives that link may be able to share it.
4. Choose **Link paid album**. Test the client view before sending the portal. The first test should use a separate test project and non-client images. Existing uploads are left in place. Avoid publishing two copies of the same album on an active client portal.

The list is fixed when you link it. Do not move, rename or replace files in linked albums. Changed files may show as unavailable. Keep the originals link valid after sale. If the connector goes offline, restore the connection and retry the preview. Removing a linked gallery from StudioFlow leaves its source folder untouched. To sell individual originals use **StudioFlow · individual photos or both**.
