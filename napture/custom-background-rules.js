// Custom dynamic-background colour rules.
//
// Napture normally derives the chrome tint from the active page. Some pages
// report a tone that does not suit them, so a rule can pin the colour for a
// hostname instead. A rule covers either that exact hostname ("domain only") or
// the hostname plus all of its subdomains.
//
// Everything here is pure: the settings page, the main process and the tests
// all agree on what a rule matches. The module loads as CommonJS in Node and as
// a plain browser script (it assigns `window.NaptureCustomBackgroundRules`).

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.NaptureCustomBackgroundRules = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
  const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
  const MAX_DOMAIN_LENGTH = 253;
  let ruleCounter = 0;

  function createRuleId() {
    ruleCounter += 1;
    return 'cbr-' + Date.now().toString(36) + '-' + ruleCounter.toString(36) +
      Math.random().toString(36).slice(2, 6);
  }

  /** Normalize `#rgb` / `#rrggbb` to lowercase `#rrggbb`. */
  function normalizeColor(value) {
    if (value == null) return null;
    const input = String(value).trim();
    if (!HEX_RE.test(input)) return null;
    let digits = input.slice(1);
    if (digits.length === 3) {
      digits = digits.split('').map((char) => char + char).join('');
    }
    return '#' + digits.toLowerCase();
  }

  /**
   * Normalize a hostname or URL to the hostname a rule is scoped to. Ports,
   * paths and schemes are dropped; anything that is not http(s) is rejected.
   */
  function normalizeDomain(value) {
    if (value == null) return null;
    let input = String(value).trim().toLowerCase();
    if (!input) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//.test(input)) {
      input = 'https://' + input;
    }

    let parsed;
    try {
      parsed = new URL(input);
    } catch (e) {
      return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;

    let host = String(parsed.hostname || '').toLowerCase();
    if (!host) return null;
    // IPv6 hostnames arrive wrapped in brackets.
    if (host.charAt(0) === '[' && host.charAt(host.length - 1) === ']') {
      host = host.slice(1, -1);
    }
    host = host.replace(/\.+$/, '');
    if (!host || host.length > MAX_DOMAIN_LENGTH) return null;
    if (/[\s*]/.test(host)) return null;
    return host;
  }

  /** Normalize one stored rule, or return null when it is not usable. */
  function normalizeRule(rule) {
    if (!rule || typeof rule !== 'object') return null;
    const domain = normalizeDomain(rule.domain);
    const color = normalizeColor(rule.color);
    if (!domain || !color) return null;

    let id = typeof rule.id === 'string' ? rule.id.trim() : '';
    if (!ID_RE.test(id)) id = createRuleId();

    const includeSubdomains = rule.includeSubdomains === true ||
      rule.includeSubdomains === 1 ||
      rule.includeSubdomains === 'true';

    return { id, domain, color, includeSubdomains };
  }

  /**
   * Read the stored rule list. Accepts the JSON string used by the settings
   * database as well as an already-parsed array. Invalid entries are dropped
   * and domains are unique (a later entry replaces the earlier one).
   */
  function parseRules(raw) {
    let list = raw;
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return [];
      try {
        list = JSON.parse(trimmed);
      } catch (e) {
        return [];
      }
    }
    if (!Array.isArray(list)) return [];

    const rules = [];
    const indexByDomain = new Map();
    list.forEach((entry) => {
      const rule = normalizeRule(entry);
      if (!rule) return;
      if (indexByDomain.has(rule.domain)) {
        const index = indexByDomain.get(rule.domain);
        rules[index] = { id: rules[index].id, domain: rule.domain, color: rule.color, includeSubdomains: rule.includeSubdomains };
      } else {
        indexByDomain.set(rule.domain, rules.length);
        rules.push(rule);
      }
    });
    return rules;
  }

  function serializeRules(rules) {
    return JSON.stringify(parseRules(rules));
  }

  function parseUrl(url) {
    if (!url) return null;
    let parsed;
    try {
      parsed = new URL(String(url));
    } catch (e) {
      return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    let hostname = String(parsed.hostname || '').toLowerCase();
    if (hostname.charAt(0) === '[' && hostname.charAt(hostname.length - 1) === ']') {
      hostname = hostname.slice(1, -1);
    }
    hostname = hostname.replace(/\.+$/, '');
    if (!hostname) return null;
    return { hostname };
  }

  function ruleMatchesUrl(rule, url) {
    const normalized = normalizeRule(rule);
    if (!normalized) return false;
    const target = parseUrl(url);
    if (!target) return false;
    if (target.hostname === normalized.domain) return true;
    return normalized.includeSubdomains && target.hostname.endsWith('.' + normalized.domain);
  }

  /**
   * Find the rule that applies to a URL. When several rules match, the most
   * specific hostname wins (an exact hostname beats a parent domain rule).
   */
  function findRuleForUrl(rules, url) {
    const target = parseUrl(url);
    if (!target) return null;

    let best = null;
    let bestScore = -1;
    parseRules(rules).forEach((rule) => {
      const exact = target.hostname === rule.domain;
      const matched = exact || (rule.includeSubdomains && target.hostname.endsWith('.' + rule.domain));
      if (!matched) return;
      const score = rule.domain.length * 2 + (exact ? 1 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = rule;
      }
    });
    return best;
  }

  /** Add a rule, or replace the existing rule for the same domain. */
  function upsertRule(rules, input) {
    const list = parseRules(rules);
    const rule = normalizeRule(input);
    if (!rule) return list;

    const byId = rule.id ? list.findIndex((item) => item.id === rule.id) : -1;
    const byDomain = list.findIndex((item) => item.domain === rule.domain);
    const index = byId !== -1 ? byId : byDomain;

    if (index !== -1) {
      // Keep the existing id so an edit updates the row in place.
      list[index] = { id: list[index].id, domain: rule.domain, color: rule.color, includeSubdomains: rule.includeSubdomains };
      if (byId !== -1 && byDomain !== -1 && byId !== byDomain) {
        list.splice(byDomain, 1);
      }
      return list;
    }

    list.push(rule);
    return list;
  }

  function removeRule(rules, id) {
    const target = String(id == null ? '' : id);
    return parseRules(rules).filter((rule) => rule.id !== target);
  }

  return {
    HEX_RE,
    normalizeColor,
    normalizeDomain,
    normalizeRule,
    parseRules,
    serializeRules,
    ruleMatchesUrl,
    findRuleForUrl,
    createRuleId,
    upsertRule,
    removeRule
  };
});
