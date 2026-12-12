#!/usr/bin/env node
'use strict';

// Signs a Napture release file with the maintainer Ed25519 private key and
// prints the detached signature, so it can be attached to the GitHub release as
// `NAME.sig` next to the file.
//
// Usage:
//   node scripts/sign-update.js --key /secure/napture-update-key.pem FILE
//   node scripts/sign-update.js --key /secure/napture-update-key.pem --write FILE
//
// --write also saves FILE.sig. Without it, only stdout gets the signature.
// The private key must stay outside this repository. See docs/UPDATE_SIGNING.md.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { signUpdateBytes, verifyUpdateSignature } = require('../napture/update-signature');

function usage(message) {
  if (message) console.error(message + '\n');
  console.error('Usage: node scripts/sign-update.js --key <private-key.pem> [--write] <file>');
  console.error('');
  console.error('  --key <path>   Ed25519 private key in PEM format (PKCS#8)');
  console.error('  --write        also save <file>.sig next to the file');
  process.exit(2);
}

function parseArgs(argv) {
  const options = { keyPath: '', filePath: '', write: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--key') {
      options.keyPath = argv[++i] || '';
    } else if (arg.startsWith('--key=')) {
      options.keyPath = arg.slice('--key='.length);
    } else if (arg === '--write') {
      options.write = true;
    } else if (arg === '--help' || arg === '-h') {
      usage();
    } else if (arg.startsWith('-')) {
      usage(`Unknown option: ${arg}`);
    } else {
      rest.push(arg);
    }
  }
  options.filePath = rest[0] || '';
  if (!options.keyPath) usage('Missing --key.');
  if (!options.filePath) usage('Missing the file to sign.');
  if (rest.length > 1) usage('Sign one file per run.');
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));

  let privateKeyPem;
  try {
    privateKeyPem = fs.readFileSync(path.resolve(options.keyPath), 'utf8');
  } catch (e) {
    console.error(`Could not read the private key at ${options.keyPath}: ${e.message}`);
    process.exit(1);
  }

  let data;
  try {
    data = fs.readFileSync(path.resolve(options.filePath));
  } catch (e) {
    console.error(`Could not read ${options.filePath}: ${e.message}`);
    process.exit(1);
  }

  let signature;
  let publicKeyPem;
  try {
    signature = signUpdateBytes(data, privateKeyPem);
    publicKeyPem = crypto.createPublicKey(crypto.createPrivateKey(privateKeyPem))
      .export({ type: 'spki', format: 'pem' });
  } catch (e) {
    console.error(`Could not sign with ${options.keyPath}: ${e.message}`);
    process.exit(1);
  }

  // Prove the signature against the matching public key before printing it, so
  // a wrong or mismatched key never reaches a release.
  const selfCheck = verifyUpdateSignature(data, signature, publicKeyPem);
  if (!selfCheck.ok) {
    console.error(`The signature did not verify against its own key (${selfCheck.reason}).`);
    process.exit(1);
  }

  if (options.write) {
    const signaturePath = path.resolve(options.filePath) + '.sig';
    fs.writeFileSync(signaturePath, signature + '\n', 'utf8');
    console.error(`Wrote ${signaturePath}`);
  }

  // The signature itself goes to stdout so it can be piped or copied.
  console.log(signature);
  console.error('');
  console.error('Attach this signature to the release as an asset named:');
  console.error(`  ${path.basename(options.filePath)}.sig`);
  console.error('');
  console.error('The matching public key (paste it into napture/update-signature.js):');
  console.error(publicKeyPem.trim());
}

main();
