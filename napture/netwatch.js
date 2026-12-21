// Napture NetWatch checks.
//
// Pure, offline checks used by the main process, the tab preload and the tests:
// - a local list of known phishing, scam and typosquatted domains: a curated
//   list plus a bundled snapshot of the HaGeZi DNS blocklists;
// - the user's own local blocklist file;
// - lookalike domains that use a brand name without belonging to the brand;
// - pages that ask for a brand password on an unrelated domain;
// - embedded frames that point to a bad domain.
//
// Nothing here uses the network. The data lists ship in the app and the user
// blocklist is a plain text file on disk.

'use strict';

const fs = require('fs');
const path = require('path');

const KNOWN_DOMAINS_FILE = path.join(__dirname, 'data', 'netwatch-domains.txt');
const HAGEZI_DOMAINS_FILE = path.join(__dirname, 'data', 'netwatch-hagezi.txt');

// Real domains for the brands people are most often tricked into trusting.
// A brand name in a host is safe only on one of its own domains.
const PROTECTED_BRANDS = [
  { name: 'roblox', display: 'Roblox', domains: ['roblox.com', 'roblox.gg'], keywords: ['roblox', 'robux'] },
  { name: 'paypal', display: 'PayPal', domains: ['paypal.com', 'paypal.me', 'paypalobjects.com'], keywords: ['paypal'] },
  { name: 'steam', display: 'Steam', domains: ['steampowered.com', 'steamcommunity.com', 'steamgames.com', 'steamusercontent.com', 'steamstatic.com'], keywords: ['steam'] },
  { name: 'discord', display: 'Discord', domains: ['discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.new', 'discord.media', 'discordstatus.com'], keywords: ['discord'] },
  {
    name: 'google',
    display: 'Google',
    domains: [
      'google.com', 'google.co.uk', 'google.de', 'google.fr', 'google.ca', 'google.com.au', 'google.co.jp',
      'google.co.in', 'google.com.br', 'google.es', 'google.it', 'google.nl', 'google.pl', 'google.ru',
      'google.ch', 'google.se', 'google.no', 'google.dk', 'google.fi', 'google.ie', 'google.pt', 'google.be',
      'google.at', 'google.co.nz', 'google.com.mx', 'google.com.ar', 'google.co.za', 'google.co.kr',
      'google.com.tw', 'google.com.hk', 'google.com.sg', 'google.com.tr', 'google.gr', 'google.cz',
      'google.ro', 'google.hu', 'google.com.ua', 'google.kz', 'gmail.com', 'youtube.com', 'youtu.be',
      'ytimg.com', 'googlevideo.com', 'googlesyndication.com', 'googleadservices.com', 'gstatic.com'
    ],
    keywords: ['google', 'gmail', 'youtube']
  },
  { name: 'microsoft', display: 'Microsoft', domains: ['microsoft.com', 'microsoftonline.com', 'microsoft.net', 'live.com', 'office.com', 'office365.com', 'outlook.com', 'hotmail.com', 'xbox.com', 'windows.com', 'bing.com', 'msn.com', 'onedrive.com', 'sharepoint.com', 'azure.com', 'msdn.com'], keywords: ['microsoft', 'outlook', 'hotmail', 'xbox', 'office 365'] },
  { name: 'apple', display: 'Apple', domains: ['apple.com', 'apple.co', 'apple.news', 'icloud.com', 'itunes.com', 'me.com', 'mzstatic.com'], keywords: ['apple', 'icloud', 'apple id'] },
  { name: 'netflix', display: 'Netflix', domains: ['netflix.com', 'netflix.net', 'nflxvideo.net', 'nflximg.net'], keywords: ['netflix'] },
  {
    name: 'amazon',
    display: 'Amazon',
    domains: [
      'amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.fr', 'amazon.ca', 'amazon.co.jp', 'amazon.in',
      'amazon.com.au', 'amazon.it', 'amazon.es', 'amazon.com.br', 'amazon.com.mx', 'amazon.nl', 'amazon.se',
      'amazon.pl', 'amazon.ae', 'amazon.sg', 'amazon.sa', 'amazon.eg', 'amazon.com.tr', 'amazon.cn', 'a2z.com'
    ],
    keywords: ['amazon']
  },
  { name: 'instagram', display: 'Instagram', domains: ['instagram.com', 'instagr.am', 'cdninstagram.com'], keywords: ['instagram'] },
  { name: 'facebook', display: 'Facebook', domains: ['facebook.com', 'fb.com', 'fb.me', 'facebook.net', 'facebookmail.com', 'fbcdn.net', 'messenger.com'], keywords: ['facebook', 'messenger'] },
  { name: 'whatsapp', display: 'WhatsApp', domains: ['whatsapp.com', 'whatsapp.net', 'wa.me'], keywords: ['whatsapp'] },
  { name: 'telegram', display: 'Telegram', domains: ['telegram.org', 'telegram.me', 't.me', 'telegra.ph'], keywords: ['telegram'] },
  { name: 'tiktok', display: 'TikTok', domains: ['tiktok.com', 'tiktokv.com', 'tiktokcdn.com', 'byteoversea.com'], keywords: ['tiktok'] },
  { name: 'snapchat', display: 'Snapchat', domains: ['snapchat.com'], keywords: ['snapchat'] },
  { name: 'twitter', display: 'Twitter', domains: ['twitter.com', 'x.com', 't.co', 'twimg.com'], keywords: ['twitter'] },
  { name: 'github', display: 'GitHub', domains: ['github.com', 'github.io', 'githubusercontent.com', 'githubassets.com'], keywords: ['github'] },
  { name: 'reddit', display: 'Reddit', domains: ['reddit.com', 'redd.it', 'redditmedia.com', 'redditstatic.com'], keywords: ['reddit'] },
  { name: 'linkedin', display: 'LinkedIn', domains: ['linkedin.com', 'licdn.com'], keywords: ['linkedin'] },
  { name: 'twitch', display: 'Twitch', domains: ['twitch.tv', 'ttvnw.net', 'jtvnw.net'], keywords: ['twitch'] },
  { name: 'spotify', display: 'Spotify', domains: ['spotify.com', 'scdn.co', 'spotifycdn.com'], keywords: ['spotify'] },
  { name: 'minecraft', display: 'Minecraft', domains: ['minecraft.net', 'mojang.com'], keywords: ['minecraft', 'mojang'] },
  { name: 'epicgames', display: 'Epic Games', domains: ['epicgames.com', 'fortnite.com', 'unrealengine.com'], keywords: ['epic games', 'epicgames', 'fortnite'] },
  { name: 'dropbox', display: 'Dropbox', domains: ['dropbox.com', 'dropboxusercontent.com'], keywords: ['dropbox'] },
  { name: 'adobe', display: 'Adobe', domains: ['adobe.com'], keywords: ['adobe'] },
  { name: 'binance', display: 'Binance', domains: ['binance.com'], keywords: ['binance'] },
  { name: 'coinbase', display: 'Coinbase', domains: ['coinbase.com'], keywords: ['coinbase'] },
  { name: 'metamask', display: 'MetaMask', domains: ['metamask.io'], keywords: ['metamask'] },
  { name: 'trustwallet', display: 'Trust Wallet', domains: ['trustwallet.com'], keywords: ['trust wallet', 'trustwallet'] },
  { name: 'blockchain', display: 'Blockchain.com', domains: ['blockchain.com'], keywords: ['blockchain.com'] },
  { name: 'kraken', display: 'Kraken', domains: ['kraken.com'], keywords: ['kraken'] },
  { name: 'opensea', display: 'OpenSea', domains: ['opensea.io'], keywords: ['opensea'] }
];

const SAFE_DECISION = Object.freeze({ suspicious: false, reason: '', domain: '', brand: '', brandName: '' });

let cachedKnownDomains = null;

function normalizeHost(host) {
  return String(host || '').trim().toLowerCase().replace(/\.+$/, '');
}

function isIpHost(host) {
  if (!host) return false;
  if (host.includes(':')) return true; // IPv6 (URL.hostname keeps the brackets)
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

// Only plain web URLs are checked. Returns the normalised host or ''.
function hostFromUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const value = rawUrl.trim();
  if (!value) return '';
  let parsed;
  try {
    parsed = new URL(value);
  } catch (e) {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  const host = normalizeHost(parsed.hostname);
  if (!host || isIpHost(host)) return '';
  return host;
}

// Canonical form used to compare a warning page with the request it grants.
// Returns '' for anything that is not a plain web URL.
function normalizeWebUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (e) {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  if (!parsed.hostname) return '';
  if (parsed.username || parsed.password) return '';
  parsed.hash = '';
  return parsed.href;
}

function isWebUrl(rawUrl) {
  return normalizeWebUrl(rawUrl) !== '';
}

// Plain text list format: one domain per line, optional "# comment".
// A trailing note after whitespace is ignored, like "paypa1.com extra".
function parseDomainList(text) {
  const domains = [];
  const seen = new Set();
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];
    const hash = line.indexOf('#');
    if (hash !== -1) line = line.slice(0, hash);
    line = line.trim();
    if (!line) continue;
    const space = line.search(/\s/);
    if (space !== -1) line = line.slice(0, space);
    const domain = normalizeHost(line);
    if (!domain || domain.indexOf('.') === -1) continue;
    if (/[\/:*?\\]/.test(domain)) continue;
    if (seen.has(domain)) continue;
    seen.add(domain);
    domains.push(domain);
  }
  return domains;
}

function readDomainsFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (e) {
    return '';
  }
}

// No path loads the full built-in catalog: the curated list plus the bundled
// HaGeZi snapshot. A path reads only that plain text list file.
function loadKnownDomains(filePath) {
  if (filePath) return parseDomainList(readDomainsFile(filePath));
  if (cachedKnownDomains) return cachedKnownDomains;
  const domains = [];
  const seen = new Set();
  for (const file of [KNOWN_DOMAINS_FILE, HAGEZI_DOMAINS_FILE]) {
    for (const domain of parseDomainList(readDomainsFile(file))) {
      if (seen.has(domain)) continue;
      seen.add(domain);
      domains.push(domain);
    }
  }
  cachedKnownDomains = domains;
  return domains;
}

function createCatalog(options = {}) {
  const knownDomains = options.knownDomains || loadKnownDomains();
  const userDomains = options.userDomains || [];
  return {
    known: knownDomains instanceof Set ? knownDomains : new Set(knownDomains),
    user: userDomains instanceof Set ? userDomains : new Set(userDomains),
    brands: Array.isArray(options.brands) ? options.brands : PROTECTED_BRANDS
  };
}

let defaultCatalog = null;
function getDefaultCatalog() {
  if (!defaultCatalog) defaultCatalog = createCatalog();
  return defaultCatalog;
}

// A listed domain also blocks its subdomains. Check each parent suffix of the
// host instead of walking the whole list, so a 100k+ domain list stays fast.
function hostMatchesList(host, domains) {
  if (!host || !domains) return false;
  const has = typeof domains.has === 'function'
    ? (candidate) => domains.has(candidate)
    : (candidate) => domains.includes(candidate);
  let candidate = host;
  while (candidate) {
    if (has(candidate)) return true;
    const dot = candidate.indexOf('.');
    if (dot === -1) break;
    candidate = candidate.slice(dot + 1);
  }
  return false;
}

function hostTokens(host) {
  return String(host || '').split('.').flatMap((label) => label.split('-')).filter(Boolean);
}

function isOfficialHost(host, brand) {
  for (const domain of brand.domains || []) {
    if (host === domain || host.endsWith('.' + domain)) return true;
  }
  return false;
}

function brandMatchesHost(host, brand) {
  const tokens = hostTokens(host);
  if (!tokens.length) return false;
  const names = [brand.name, ...(brand.aliases || [])];
  return names.some((name) => tokens.includes(name));
}

function matchLookalikeBrand(host, brands = PROTECTED_BRANDS) {
  for (const brand of brands) {
    if (!brandMatchesHost(host, brand)) continue;
    if (isOfficialHost(host, brand)) continue;
    return brand;
  }
  return null;
}

function containsPhrase(haystack, phrase) {
  const needle = String(phrase || '').toLowerCase().trim();
  if (!needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^a-z0-9])' + escaped + '([^a-z0-9]|$)').test(haystack);
}

// A page claims a brand login when its title or form text names a brand, but
// the page is not on one of that brand's real domains.
function detectBrandLoginClaim({ url, title, text } = {}, catalog) {
  const host = hostFromUrl(url);
  if (!host) return null;
  const brands = (catalog || getDefaultCatalog()).brands;
  const haystack = (String(title || '') + ' ' + String(text || '')).toLowerCase();
  if (!haystack.trim()) return null;

  for (const brand of brands) {
    if (isOfficialHost(host, brand)) continue;
    const words = [brand.name, ...(brand.aliases || []), ...(brand.keywords || [])];
    if (!words.some((word) => containsPhrase(haystack, word))) continue;
    return { brand: brand.name, brandName: brand.display, domain: host };
  }
  return null;
}

function checkUrl(rawUrl, catalog) {
  const host = hostFromUrl(rawUrl);
  if (!host) return { ...SAFE_DECISION };
  const active = catalog || getDefaultCatalog();

  if (hostMatchesList(host, active.user)) {
    return { suspicious: true, reason: 'user-blocklist', domain: host, brand: '', brandName: '' };
  }
  if (hostMatchesList(host, active.known)) {
    return { suspicious: true, reason: 'blocklist', domain: host, brand: '', brandName: '' };
  }
  const brand = matchLookalikeBrand(host, active.brands);
  if (brand) {
    return {
      suspicious: true,
      reason: 'lookalike',
      domain: host,
      brand: brand.name,
      brandName: brand.display
    };
  }
  return { ...SAFE_DECISION };
}

// An embedded frame is blocked when its address is a known bad domain or a
// lookalike. Relative or non-web addresses are left alone.
function checkIframe(rawSrc, catalog) {
  const result = checkUrl(rawSrc, catalog);
  return { blocked: result.suspicious, ...result };
}

// The decision for a page the user is on. A bad domain wins. Otherwise a
// visible password input plus a brand claim on an unrelated domain warns.
function evaluatePage({ url, title, text, hasPassword, hasBadIframe } = {}, catalog) {
  const result = checkUrl(url, catalog);
  if (result.suspicious) return { ...result, trigger: 'navigation' };

  if (hasPassword === true) {
    const claim = detectBrandLoginClaim({ url, title, text }, catalog);
    if (claim) {
      return {
        suspicious: true,
        reason: 'brand-login',
        domain: claim.domain,
        brand: claim.brand,
        brandName: claim.brandName,
        trigger: 'content'
      };
    }
  }

  if (hasPassword === true && hasBadIframe === true) {
    const host = hostFromUrl(url);
    if (host) {
      return {
        suspicious: true,
        reason: 'scam-iframe',
        domain: host,
        brand: '',
        brandName: '',
        trigger: 'content'
      };
    }
  }

  return { ...SAFE_DECISION, trigger: '' };
}

function buildNetWatchPageUrl(targetUrl, decision = {}) {
  const params = new URLSearchParams();
  params.set('url', String(targetUrl || ''));
  params.set('reason', String(decision.reason || 'blocklist'));
  if (decision.brand) params.set('brand', String(decision.brand));
  if (decision.domain) params.set('domain', String(decision.domain));
  if (decision.blockedFrame) params.set('frame', String(decision.blockedFrame));
  return `napture://netwatch?${params.toString()}`;
}

function parseNetWatchPageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (e) {
    return null;
  }
  if (parsed.protocol !== 'napture:') return null;
  const host = (parsed.hostname || parsed.host || '').toLowerCase();
  if (host !== 'netwatch') return null;
  return {
    targetUrl: parsed.searchParams.get('url') || '',
    reason: parsed.searchParams.get('reason') || 'blocklist',
    brand: parsed.searchParams.get('brand') || '',
    domain: parsed.searchParams.get('domain') || '',
    blockedFrame: parsed.searchParams.get('frame') || ''
  };
}

function getBrand(name) {
  const key = String(name || '').toLowerCase();
  return PROTECTED_BRANDS.find((brand) => brand.name === key) || null;
}

module.exports = {
  PROTECTED_BRANDS,
  KNOWN_DOMAINS_FILE,
  HAGEZI_DOMAINS_FILE,
  SAFE_DECISION,
  normalizeHost,
  normalizeWebUrl,
  isWebUrl,
  hostFromUrl,
  parseDomainList,
  loadKnownDomains,
  createCatalog,
  hostMatchesList,
  matchLookalikeBrand,
  detectBrandLoginClaim,
  checkUrl,
  checkIframe,
  evaluatePage,
  buildNetWatchPageUrl,
  parseNetWatchPageUrl,
  getBrand
};
