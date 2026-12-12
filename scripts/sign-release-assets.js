#!/usr/bin/env node
'use strict';

// Signs every release file given on the command line and writes the detached
// signature next to it as `NAME.sig`. The release workflow calls this with the
// installers it just built.
//
// The private key comes from the UPDATE_SIGNING_KEY environment variable, which
// the workflow fills from a repository secret. It is never printed and never
// written to disk by this script.
//
//   UPDATE_SIGNING_KEY="$(cat key.pem)" node scripts/sign-release-assets.js dist/file.exe

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { signUpdateBytes, verifyUpdateSignature } = require('../napture/update-signature');

function fail(message) {
  console.error('error: ' + message);
  process.exit(1);
}

const files = process.argv.slice(2);
if (files.length === 0) {
  fail('no release files were given to sign.');
}

const privateKeyPem = String(process.env.UPDATE_SIGNING_KEY || '').trim();
if (!privateKeyPem) {
  fail('UPDATE_SIGNING_KEY is not set. Refusing to publish an unsigned release. '
    + 'Add the Ed25519 update signing private key as a repository secret.');
}

let publicKeyPem;
try {
  const key = crypto.createPrivateKey(privateKeyPem);
  if (key.asymmetricKeyType !== 'ed25519') {
    fail('UPDATE_SIGNING_KEY is not an Ed25519 private key. Refusing to publish.');
  }
  publicKeyPem = crypto.createPublicKey(key).export({ type: 'spki', format: 'pem' });
} catch (e) {
  fail('UPDATE_SIGNING_KEY could not be read as a private key: ' + e.message);
}

for (const file of files) {
  const filePath = path.resolve(file);
  const name = path.basename(filePath);
  let data;
  try {
    data = fs.readFileSync(filePath);
  } catch (e) {
    fail('could not read ' + name + ': ' + e.message);
  }

  let signature;
  try {
    signature = signUpdateBytes(data, privateKeyPem);
  } catch (e) {
    fail('could not sign ' + name + ': ' + e.message);
  }

  // Prove the signature against its own key before it reaches the release.
  const check = verifyUpdateSignature(data, signature, publicKeyPem);
  if (!check.ok) {
    fail('the signature for ' + name + ' did not verify (' + check.reason + ').');
  }

  const signaturePath = filePath + '.sig';
  fs.writeFileSync(signaturePath, signature + '\n', 'utf8');
  console.log(path.basename(signaturePath) + '  <-  ' + name);
}

console.log('Signed ' + files.length + ' release file(s).');
