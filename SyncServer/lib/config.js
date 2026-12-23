'use strict';

const path = require('node:path');

const DEFAULTS = {
  host: '0.0.0.0',
  port: 8790,
  pairTtlDays: 240,
  linkTtlMs: 10 * 60 * 1000,
  cleanupIntervalMs: 60 * 60 * 1000,
  maxBodyBytes: 8 * 1024 * 1024,
  maxEntryBytes: 4 * 1024 * 1024,
  maxPiecesPerRequest: 500,
  maxPageSize: 500,
  maxPairs: 1000,
  maxPairPieces: 50000,
  maxPairBytes: 64 * 1024 * 1024,
  maxTotalBytes: 512 * 1024 * 1024,
  rateLimitWindowMs: 60 * 1000,
  rateLimitCreatePerIp: 30,
  rateLimitJoinPerIp: 60,
  rateLimitPushPerPair: 600,
  rateLimitPushPerIp: 600,
  rateLimitPullPerPair: 300,
  rateLimitPullPerIp: 300,
  rateLimitConfirmPerPair: 300,
  rateLimitConfirmPerIp: 300,
  rateLimitUnlinkPerPair: 30,
  rateLimitUnlinkPerIp: 30
};

function parsePositiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function loadConfig(env = process.env) {
  const pairTtlDays = parsePositiveNumber(env.PAIR_TTL_DAYS, DEFAULTS.pairTtlDays);
  const positive = (name, key) => Math.floor(parsePositiveNumber(env[name], DEFAULTS[key]));
  return {
    host: typeof env.HOST === 'string' && env.HOST.trim() ? env.HOST.trim() : DEFAULTS.host,
    port: Math.floor(parsePositiveNumber(env.PORT, DEFAULTS.port)),
    dataDir: typeof env.DATA_DIR === 'string' && env.DATA_DIR.trim()
      ? path.resolve(env.DATA_DIR.trim())
      : path.join(__dirname, '..', 'data'),
    pairTtlMs: pairTtlDays * 24 * 60 * 60 * 1000,
    linkTtlMs: parsePositiveNumber(env.LINK_TTL_MS, DEFAULTS.linkTtlMs),
    cleanupIntervalMs: parsePositiveNumber(env.CLEANUP_INTERVAL_MS, DEFAULTS.cleanupIntervalMs),
    maxBodyBytes: parsePositiveNumber(env.MAX_BODY_BYTES, DEFAULTS.maxBodyBytes),
    maxEntryBytes: parsePositiveNumber(env.MAX_ENTRY_BYTES, DEFAULTS.maxEntryBytes),
    maxPiecesPerRequest: positive('MAX_PIECES_PER_REQUEST', 'maxPiecesPerRequest'),
    maxPageSize: positive('MAX_PAGE_SIZE', 'maxPageSize'),
    maxPairs: positive('MAX_PAIRS', 'maxPairs'),
    maxPairPieces: positive('MAX_PAIR_PIECES', 'maxPairPieces'),
    maxPairBytes: parsePositiveNumber(env.MAX_PAIR_BYTES, DEFAULTS.maxPairBytes),
    maxTotalBytes: parsePositiveNumber(env.MAX_TOTAL_BYTES, DEFAULTS.maxTotalBytes),
    rateLimitWindowMs: parsePositiveNumber(env.RATE_LIMIT_WINDOW_MS, DEFAULTS.rateLimitWindowMs),
    rateLimitCreatePerIp: positive('RATE_LIMIT_CREATE_PER_IP', 'rateLimitCreatePerIp'),
    rateLimitJoinPerIp: positive('RATE_LIMIT_JOIN_PER_IP', 'rateLimitJoinPerIp'),
    rateLimitPushPerPair: positive('RATE_LIMIT_PUSH_PER_PAIR', 'rateLimitPushPerPair'),
    rateLimitPushPerIp: positive('RATE_LIMIT_PUSH_PER_IP', 'rateLimitPushPerIp'),
    rateLimitPullPerPair: positive('RATE_LIMIT_PULL_PER_PAIR', 'rateLimitPullPerPair'),
    rateLimitPullPerIp: positive('RATE_LIMIT_PULL_PER_IP', 'rateLimitPullPerIp'),
    rateLimitConfirmPerPair: positive('RATE_LIMIT_CONFIRM_PER_PAIR', 'rateLimitConfirmPerPair'),
    rateLimitConfirmPerIp: positive('RATE_LIMIT_CONFIRM_PER_IP', 'rateLimitConfirmPerIp'),
    rateLimitUnlinkPerPair: positive('RATE_LIMIT_UNLINK_PER_PAIR', 'rateLimitUnlinkPerPair'),
    rateLimitUnlinkPerIp: positive('RATE_LIMIT_UNLINK_PER_IP', 'rateLimitUnlinkPerIp')
  };
}

module.exports = { loadConfig, DEFAULTS };
