'use strict';

const path = require('node:path');

const DEFAULTS = {
  host: '0.0.0.0',
  port: 8790,
  pairTtlDays: 240,
  linkTtlMs: 10 * 60 * 1000,
  cleanupIntervalMs: 60 * 60 * 1000,
  maxBodyBytes: 8 * 1024 * 1024
};

function parsePositiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function loadConfig(env = process.env) {
  const pairTtlDays = parsePositiveNumber(env.PAIR_TTL_DAYS, DEFAULTS.pairTtlDays);
  return {
    host: typeof env.HOST === 'string' && env.HOST.trim() ? env.HOST.trim() : DEFAULTS.host,
    port: Math.floor(parsePositiveNumber(env.PORT, DEFAULTS.port)),
    dataDir: typeof env.DATA_DIR === 'string' && env.DATA_DIR.trim()
      ? path.resolve(env.DATA_DIR.trim())
      : path.join(__dirname, '..', 'data'),
    pairTtlMs: pairTtlDays * 24 * 60 * 60 * 1000,
    linkTtlMs: parsePositiveNumber(env.LINK_TTL_MS, DEFAULTS.linkTtlMs),
    cleanupIntervalMs: parsePositiveNumber(env.CLEANUP_INTERVAL_MS, DEFAULTS.cleanupIntervalMs),
    maxBodyBytes: parsePositiveNumber(env.MAX_BODY_BYTES, DEFAULTS.maxBodyBytes)
  };
}

module.exports = { loadConfig, DEFAULTS };
