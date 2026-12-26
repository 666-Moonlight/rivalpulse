import dns from 'node:dns/promises';
import net from 'node:net';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  'host.docker.internal',
  'gateway.docker.internal',
  '0.0.0.0',
]);

const BLOCKED_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
  '.lan',
  '.corp',
];

function parseIpv4(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => {
    if (!/^\d+$/.test(p)) return NaN;
    return Number(p);
  });
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

/**
 * Returns true if an IPv4 or IPv6 address is private, loopback, link-local,
 * carrier-grade NAT, cloud metadata, multicast, or otherwise non-public.
 */
export function isPrivateOrBlockedIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return true;
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();

  const version = net.isIP(ip);
  if (version === 4) {
    const [a, b] = parseIpv4(ip) || [];
    if (a === undefined) return true;
    if (a === 0) return true; // 0.0.0.0/8 "this network"
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 Loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 Link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 0 && ip.startsWith('192.0.0.')) return true; // IETF protocol
    if (a === 192 && b === 0 && ip.startsWith('192.0.2.')) return true; // TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
    if (a === 198 && b === 51 && ip.startsWith('198.51.100.')) return true; // TEST-NET-2
    if (a === 203 && b === 0 && ip.startsWith('203.0.113.')) return true; // TEST-NET-3
    if (a >= 224) return true; // Multicast (224+) and Reserved (240+)
    return false;
  }

  if (version === 6) {
    // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
    if (ip.startsWith('::ffff:')) {
      const suffix = ip.slice('::ffff:'.length);
      if (net.isIP(suffix) === 4) {
        return isPrivateOrBlockedIp(suffix);
      }
      const hexParts = suffix.split(':');
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0], 16);
        const lo = Number.parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
          return isPrivateOrBlockedIp(ipv4);
        }
      }
    }

    if (ip === '::' || ip === '::1') return true; // Unspecified & loopback
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // fc00::/7 Unique local
    if (/^fe[89ab]/.test(ip)) return true; // fe80::/10 Link-local
    if (ip.startsWith('ff')) return true; // ff00::/8 Multicast
    if (ip.startsWith('2001:db8:')) return true; // Documentation
    if (ip.startsWith('100::')) return true; // Discard-Only
    if (ip.startsWith('64:ff9b:')) return true; // NAT64 well-known prefix
    return false;
  }

  // Catch numeric/octal/hex shorthand IP encodings (e.g. http://2130706433 or http://0x7f000001)
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(ip)) return true;
  return false;
}

/**
 * Synchronous URL validation + SSRF guard (blocks non-HTTP(S), private IPs,
 * localhost, internal domains, metadata endpoints, and credentials in URLs).
 */
export function validatePublicUrlSync(rawInput) {
  if (typeof rawInput !== 'string') {
    throw new Error('URL must be a non-empty string.');
  }
  let candidate = rawInput.trim();
  if (!candidate) {
    throw new Error('Please enter a competitor domain or URL.');
  }
  if (candidate.length > 2048) {
    throw new Error('URL exceeds maximum allowed length (2048 characters).');
  }

  // Reject explicit non-http(s) schemes before prepending https://
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(candidate)) {
    if (!/^https?:\/\//i.test(candidate)) {
      throw new Error('Only public http:// and https:// URLs are allowed.');
    }
  } else {
    candidate = `https://${candidate}`;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Invalid URL format. Example: linear.app or https://stripe.com/pricing');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only public http:// and https:// URLs are allowed.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not allowed.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const unbracketedHost = hostname.replace(/^\[|\]$/g, '');

  if (!unbracketedHost) {
    throw new Error('URL must include a valid public domain.');
  }

  if (BLOCKED_HOSTNAMES.has(unbracketedHost)) {
    throw new Error('Blocked private or internal host.');
  }

  for (const suffix of BLOCKED_SUFFIXES) {
    if (unbracketedHost.endsWith(suffix)) {
      throw new Error('Blocked internal or local domain.');
    }
  }

  // Block raw IP literals if private/internal (also reject raw numeric/hex IPs)
  if (net.isIP(unbracketedHost) || /^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(unbracketedHost)) {
    if (isPrivateOrBlockedIp(unbracketedHost)) {
      throw new Error('Blocked private, loopback, or metadata IP address.');
    }
    throw new Error('Please enter a public domain name rather than a bare IP address.');
  }

  // Require at least one dot and a valid-looking TLD (2-63 chars)
  if (!unbracketedHost.includes('.')) {
    throw new Error('Please enter a fully qualified public domain (for example, linear.app).');
  }

  const labels = unbracketedHost.split('.');
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,63}$|^xn--[a-z0-9-]{2,59}$/i.test(tld)) {
    throw new Error('Domain must end with a valid public top-level domain.');
  }

  for (const label of labels) {
    if (!label || label.length > 63 || !/^[a-z0-9-]+$/i.test(label) || label.startsWith('-') || label.endsWith('-')) {
      throw new Error('Domain contains invalid hostname characters.');
    }
  }

  // Restrict to standard web ports to prevent internal service scanning
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new Error('Only standard HTTP/HTTPS ports (80, 443) are permitted.');
  }

  // Normalize fragment away
  parsed.hash = '';

  return {
    url: parsed.toString(),
    hostname: unbracketedHost,
    domain: unbracketedHost.replace(/^www\./, ''),
    origin: parsed.origin,
    pathname: parsed.pathname || '/',
  };
}

/**
 * Full async SSRF validator: validates syntax/hostname AND resolves DNS A/AAAA records
 * to block DNS rebinding or domains resolving to private/loopback/metadata IPs.
 */
export async function validatePublicUrl(rawInput, { resolveDns = true, lookupFn = dns.lookup } = {}) {
  const validated = validatePublicUrlSync(rawInput);

  if (resolveDns) {
    let records;
    try {
      records = await lookupFn(validated.hostname, { all: true, verbatim: true });
    } catch (err) {
      if (err && (err.code === 'ENOTFOUND' || err.code === 'EAI_NONAME')) {
        throw new Error(`Domain "${validated.hostname}" could not be resolved.`);
      }
      // Transient DNS lookup failure (e.g. offline test) — still fail closed when resolveDns is explicitly requested
      throw new Error(`Unable to verify DNS safety for "${validated.hostname}".`);
    }

    if (!Array.isArray(records) || records.length === 0) {
      throw new Error(`Domain "${validated.hostname}" did not resolve to any public address.`);
    }

    for (const record of records) {
      if (isPrivateOrBlockedIp(record.address)) {
        throw new Error(`Blocked host "${validated.hostname}": resolved to a private or reserved IP address.`);
      }
    }
  }

  return validated;
}
