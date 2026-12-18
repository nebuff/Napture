// DNS preference helpers. Plain DNS presets feed Node's resolver in the main
// process; DNS over HTTPS presets become Chromium command-line switches that
// are read when the app starts. Both are applied before app ready.
const dns = require('dns');
const net = require('net');

const DNS_PROVIDERS = {
  system: { label: 'System default', servers: [] },
  cloudflare: { label: 'Cloudflare', servers: ['1.1.1.1', '1.0.0.1'] },
  google: { label: 'Google Public DNS', servers: ['8.8.8.8', '8.8.4.4'] },
  quad9: { label: 'Quad9', servers: ['9.9.9.9', '149.112.112.112'] },
  opendns: { label: 'OpenDNS', servers: ['208.67.222.222', '208.67.220.220'] },
  custom: { label: 'Custom DNS', servers: [] }
};

const DOH_PROVIDERS = {
  os: '',
  cloudflare: 'https://cloudflare-dns.com/dns-query',
  google: 'https://dns.google/dns-query',
  quad9: 'https://dns.quad9.net/dns-query',
  adguard: 'https://dns.adguard-dns.com/dns-query',
  custom: ''
};

const DOH_MODES = new Set(['secure', 'automatic']);

function normalizeDnsServer(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';

  if (raw.startsWith('[')) {
    const match = /^\[([^\]]+)\](?::(\d+))?$/.exec(raw);
    if (!match || net.isIP(match[1]) !== 6) return '';
    if (match[2] === undefined) return match[1];
    const port = Number(match[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return '';
    return '[' + match[1] + ']:' + port;
  }

  if (net.isIP(raw) === 6) return raw;

  const v4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/.exec(raw);
  if (v4WithPort) {
    if (net.isIP(v4WithPort[1]) !== 4) return '';
    const port = Number(v4WithPort[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return '';
    return v4WithPort[1] + ':' + port;
  }

  if (net.isIP(raw) === 4) return raw;
  return '';
}

function normalizeDohUrl(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  if (!/^https:\/\/[^\s]+$/i.test(raw)) return '';
  // RFC 6570 DNS templates may carry {?dns}; check the base URL.
  const plain = raw.replace(/\{\??[^}]*\}/g, '');
  try {
    const parsed = new URL(plain);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return '';
  } catch (e) {
    return '';
  }
  return raw;
}

function resolveDnsConfig(settings) {
  const source = settings && typeof settings === 'object' ? settings : {};
  const provider = Object.prototype.hasOwnProperty.call(DNS_PROVIDERS, source.dnsProvider)
    ? source.dnsProvider
    : 'system';

  let servers = DNS_PROVIDERS[provider].servers.slice();
  if (provider === 'custom') {
    servers = [source.customDnsPrimary, source.customDnsSecondary]
      .map(normalizeDnsServer)
      .filter(Boolean);
  }

  const dohProvider = Object.prototype.hasOwnProperty.call(DOH_PROVIDERS, source.secureDns)
    ? source.secureDns
    : 'cloudflare';
  const dohEnabled = source.secureDnsEnabled === true;
  let dohMode = DOH_MODES.has(source.dnsOverHttpsMode) ? source.dnsOverHttpsMode : 'secure';
  let dohTemplate = '';

  if (dohEnabled) {
    if (dohProvider === 'custom') dohTemplate = normalizeDohUrl(source.customDohUrl);
    else dohTemplate = DOH_PROVIDERS[dohProvider] || '';
    // "Automatic (use system resolver)" has no fixed template.
    if (dohProvider === 'os') dohMode = 'automatic';
    // A custom provider without a usable HTTPS URL must not break DNS.
    if (dohProvider !== 'os' && !dohTemplate) dohMode = 'off';
  }

  return {
    provider,
    servers,
    dohEnabled,
    dohProvider,
    dohMode: dohEnabled ? dohMode : 'off',
    dohTemplate
  };
}

function chromiumDnsSwitches(settings) {
  const config = resolveDnsConfig(settings);
  if (!config.dohEnabled || config.dohMode === 'off') {
    return [['dns-over-https-mode', 'off']];
  }
  const switches = [['dns-over-https-mode', config.dohMode]];
  if (config.dohTemplate) switches.push(['dns-over-https-templates', config.dohTemplate]);
  return switches;
}

function applyDnsSettings({ app, settings, dnsModule = dns, logger = console } = {}) {
  const config = resolveDnsConfig(settings);

  if (config.servers.length > 0) {
    try {
      dnsModule.setServers(config.servers);
    } catch (e) {
      if (logger && typeof logger.warn === 'function') {
        logger.warn('[DNS] Could not set main-process DNS servers:', e && e.message);
      }
    }
  }

  if (app && app.commandLine && typeof app.commandLine.appendSwitch === 'function') {
    for (const [name, value] of chromiumDnsSwitches(settings)) {
      try {
        app.commandLine.appendSwitch(name, value);
      } catch (e) {}
    }
  }

  return config;
}

module.exports = {
  DNS_PROVIDERS,
  DOH_PROVIDERS,
  normalizeDnsServer,
  normalizeDohUrl,
  resolveDnsConfig,
  chromiumDnsSwitches,
  applyDnsSettings
};
