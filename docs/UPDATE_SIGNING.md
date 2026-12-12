# Signing Napture updates

Napture only installs an update when it can prove the file came from the
maintainer. The proof is a detached Ed25519 signature that is published next to
each release file.

The app holds one public key, in `napture/update-signature.js`
(`PINNED_UPDATE_PUBLIC_KEY_PEM`). Until that value is filled in, every update is
refused: the app fails closed.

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

## 3. Sign a release file

For each file Napture can install (`*-update.zip`, `.exe`, `.dmg`, `.deb`,
`.rpm`, `.AppImage`, `.tar.gz`):

```sh
node scripts/sign-update.js --key /secure/napture-update-key.pem --write dist/napture-0.27.0-x64-update.zip
```

The script checks its own signature, writes `dist/napture-0.27.0-x64-update.zip.sig`,
and prints the signature and the public key.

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
