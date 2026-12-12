# Signing Napture updates

Napture only installs an update when it can prove the file came from the
maintainer. The proof is a detached Ed25519 signature that is published next to
each release file.

The app holds one public key, in `napture/update-signature.js`
(`PINNED_UPDATE_PUBLIC_KEY_PEM`). Until that value is filled in, every update is
refused: the app fails closed.

## 0. Make a release

The release workflow reads the version from two inputs, so no version or `--beta`
flag has to be passed by hand:

1. Push the code you want to release to `main`.
2. Open Actions -> Release Draft -> Run workflow.
3. Type the plain version in **version**, for example `0.26.7`.
4. Tick **beta** for a prerelease, or leave it clear for a normal release.
5. Keep **platforms** on `all`. Tick **force** only to upload into a tag that
   already exists; without it the workflow stops when the tag is taken.
6. When the workflow finishes, review the draft on the releases page and publish
   it.

The workflow builds the full version and the tag itself: beta clear gives
`0.26.7` and the tag `v0.26.7`, beta ticked gives `0.26.7-beta` and the tag
`v0.26.7-beta` as a prerelease. It writes the version into `package.json`,
`versions.json` and `scripts/publish/state.json` before the build, so the
installers, the tag, the release name and the prerelease flag all agree. A typed
`v0.26.7` or `0.26.7-beta` is accepted and normalised; the beta toggle decides
the channel.

Example: version `0.27.0` with **beta** ticked publishes a draft named
`v0.27.0-beta`, marked as a prerelease, with the app version `0.27.0-beta`.

`scripts/publish/version.sh` still works for local releases; it is not needed
for the workflow.

## 1. Make the key pair (once)

Run this on a trusted machine, outside this repository:

```sh
openssl genpkey -algorithm ED25519 -out napture-update-key.pem
openssl pkey -in napture-update-key.pem -pubout -out napture-update-key.pub.pem
```

Keep `napture-update-key.pem` (the private key) offline. Copy the text of
`napture-update-key.pub.pem` (the public key) into
`napture/update-signature.js`:

```js
const PINNED_UPDATE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
...the public key...
-----END PUBLIC KEY-----`;
```

A backup of the private key is required. If it is lost, no future update can be
installed by an existing copy of Napture.

## 2. Never commit the private key

- Do not put the private key in this repository, in an issue, in a pull request,
  in a release asset, or in chat.
- Do not paste it into a build script or CI log.
- Add the file name to `.gitignore` on your own machine if you keep the key in
  the same folder while signing.

The public key is safe to publish. That is the point of a key pair.

## 3. Sign the release files

The release workflow does this for you. Each platform job runs
`scripts/publish/sign-assets.sh` after the build, signs every installable asset,
and `ci-publish.sh` uploads the `.sig` files into the same draft release. The job
fails, before anything is published, when the secret is missing or any asset has
no `.sig`.

Add the private key as a repository secret named `UPDATE_SIGNING_KEY` (the whole
PEM text). Keep an offline copy of the key as well.

To sign a file by hand on a trusted machine:

```sh
node scripts/sign-update.js --key /secure/napture-update-key.pem --write dist/napture-0.27.0-x64-linux.AppImage
```

The script checks its own signature, writes
`dist/napture-0.27.0-x64-linux.AppImage.sig`, and prints the signature and the
public key. The CI signing script is `scripts/sign-release-assets.js`; it reads
the key from `UPDATE_SIGNING_KEY` and never prints it.

## 4. Attach the signatures to the release

Upload every `.sig` file to the same GitHub release as the file it signs, with
the same name plus `.sig`:

```
napture-0.27.0-x64-update.zip
napture-0.27.0-x64-update.zip.sig
napture-0.27.0-x64-windows.exe
napture-0.27.0-x64-windows.exe.sig
```

Napture downloads `<package url>.sig` next to the package and checks the bytes it
saved. If the signature is missing, malformed, made with another key, or does not
match the bytes, the file is deleted and the update is refused with
"This update could not be verified, so it was not installed."

## 5. Keep the pin stable

Replace the pinned public key only when the key is rotated on purpose, and sign
that release with the old key as well until existing copies have updated.
