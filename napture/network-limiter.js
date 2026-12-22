// Pure helpers for the optional Network limiter.
//
// The limiter caps Napture's own network speed and formats the live speed
// readouts. Everything runs locally and offline; nothing is reported anywhere.

'use strict';

const KB = 1024;
const MB = 1024 * KB;

const DEFAULT_CAP = '1mb';

// Speed cap choices, in the same style as the Settings dropdown.
const SPEED_CAPS = [
  { id: 'unlimited', bytesPerSecond: 0, labelKey: 'network_limiter_cap_unlimited' },
  { id: '56kb', bytesPerSecond: 56 * KB, labelKey: 'network_limiter_cap_56kb' },
  { id: '256kb', bytesPerSecond: 256 * KB, labelKey: 'network_limiter_cap_256kb' },
  { id: '1mb', bytesPerSecond: 1 * MB, labelKey: 'network_limiter_cap_1mb' },
  { id: '5mb', bytesPerSecond: 5 * MB, labelKey: 'network_limiter_cap_5mb' },
  { id: '10mb', bytesPerSecond: 10 * MB, labelKey: 'network_limiter_cap_10mb' },
  { id: '25mb', bytesPerSecond: 25 * MB, labelKey: 'network_limiter_cap_25mb' }
];

function normalizeCap(value) {
  const id = String(value == null ? '' : value).trim().toLowerCase();
  return SPEED_CAPS.some((cap) => cap.id === id) ? id : DEFAULT_CAP;
}

function getCap(id) {
  const normalized = normalizeCap(id);
  return SPEED_CAPS.find((cap) => cap.id === normalized) || SPEED_CAPS.find((cap) => cap.id === DEFAULT_CAP);
}

function capBytesPerSecond(id) {
  return getCap(id).bytesPerSecond;
}

// The limiter is active only when it is switched on and the chosen cap is a
// real speed (not Unlimited).
function evaluateLimiter(enabled, capId) {
  const cap = normalizeCap(capId);
  const bytesPerSecond = capBytesPerSecond(cap);
  return {
    enabled: enabled === true,
    cap,
    bytesPerSecond,
    active: enabled === true && bytesPerSecond > 0
  };
}

// Readout text: "0.0 KB/s", "512.0 KB/s", "1.5 MB/s".
function formatSpeed(bytesPerSecond) {
  const value = Number(bytesPerSecond);
  if (!Number.isFinite(value) || value <= 0) return '0.0 KB/s';
  if (value >= MB) return (value / MB).toFixed(1) + ' MB/s';
  return (value / KB).toFixed(1) + ' KB/s';
}

// Split a webRequest onCompleted details object into downloaded (received)
// and uploaded (sent) bytes.
function bytesFromRequestDetails(details) {
  if (!details || typeof details !== 'object') return { received: 0, sent: 0 };
  if (details.fromCache === true) return { received: 0, sent: 0 };

  let received = 0;
  const headers = details.responseHeaders;
  if (headers && typeof headers === 'object') {
    for (const key of Object.keys(headers)) {
      if (String(key).toLowerCase() !== 'content-length') continue;
      const raw = headers[key];
      const first = Array.isArray(raw) ? raw[0] : raw;
      const parsed = Number(first);
      if (Number.isFinite(parsed) && parsed > 0) received = Math.floor(parsed);
      break;
    }
  }

  let sent = 0;
  if (Array.isArray(details.uploadData)) {
    for (const entry of details.uploadData) {
      if (!entry) continue;
      const bytes = entry.bytes;
      if (bytes == null) continue;
      if (typeof bytes === 'string') sent += Buffer.byteLength(bytes);
      else if (typeof bytes.byteLength === 'number') sent += bytes.byteLength;
      else if (typeof bytes.length === 'number') sent += bytes.length;
    }
  }

  return { received, sent };
}

module.exports = {
  KB,
  MB,
  DEFAULT_CAP,
  SPEED_CAPS,
  normalizeCap,
  getCap,
  capBytesPerSecond,
  evaluateLimiter,
  formatSpeed,
  bytesFromRequestDetails
};
