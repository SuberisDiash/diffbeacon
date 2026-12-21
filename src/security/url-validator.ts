import dns from 'node:dns/promises';
import net from 'node:net';

export class UrlValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UrlValidationError';
  }
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const octet = Number.parseInt(part, 10);
    if (octet < 0 || octet > 255) return null;
    value = (value << 8) + octet;
  }
  return value >>> 0;
}

export function isPrivateIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) {
      return isPrivateIp(mapped);
    }
  }

  if (net.isIPv4(ip)) {
    const num = ipv4ToInt(ip);
    if (num === null) return true;
    const first = (num >>> 24) & 0xff;
    const second = (num >>> 16) & 0xff;

    // 0.0.0.0/8 (this network)
    if (first === 0) return true;
    // 10.0.0.0/8 (RFC1918)
    if (first === 10) return true;
    // 100.64.0.0/10 (CGNAT)
    if (first === 100 && second >= 64 && second <= 127) return true;
    // 127.0.0.0/8 (loopback)
    if (first === 127) return true;
    // 169.254.0.0/16 (link-local & cloud metadata)
    if (first === 169 && second === 254) return true;
    // 172.16.0.0/12 (RFC1918)
    if (first === 172 && second >= 16 && second <= 31) return true;
    // 192.0.0.0/24 & 192.0.2.0/24
    if (first === 192 && second === 0) return true;
    // 192.168.0.0/16 (RFC1918)
    if (first === 192 && second === 168) return true;
    // 198.18.0.0/15 (benchmarking)
    if (first === 198 && (second === 18 || second === 19)) return true;
    // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved/broadcast)
    if (first >= 224) return true;

    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    // Unique local fc00::/7 (fc.. or fd..)
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    // Link-local fe80::/10 (fe80..febf)
    if (/^fe[89ab]/.test(ip)) return true;
    // Multicast ff00::/8
    if (ip.startsWith('ff')) return true;
    return false;
  }

  return false;
}

export function validateUrlSyntax(
  rawUrl: string,
  allowPrivateUrls: boolean
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new UrlValidationError('Invalid URL format. Use a full http:// or https:// URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UrlValidationError('Only http:// and https:// URLs are allowed.');
  }

  if (parsed.username || parsed.password) {
    throw new UrlValidationError('Embedded credentials in target URLs are not allowed.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    throw new UrlValidationError('URL hostname is required.');
  }

  if (!allowPrivateUrls) {
    if (
      BLOCKED_HOSTNAMES.has(hostname) ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal')
    ) {
      throw new UrlValidationError(
        `Blocked private/local hostname "${hostname}". Set ALLOW_PRIVATE_URLS=true only for local testing.`
      );
    }

    if (net.isIP(hostname) !== 0 && isPrivateIp(hostname)) {
      throw new UrlValidationError(
        `Blocked private/loopback IP address "${hostname}". Set ALLOW_PRIVATE_URLS=true only for local testing.`
      );
    }
  }

  return parsed;
}

export async function validateUrlForFetch(
  rawUrl: string,
  allowPrivateUrls: boolean,
  lookupFn: typeof dns.lookup = dns.lookup
): Promise<URL> {
  const parsed = validateUrlSyntax(rawUrl, allowPrivateUrls);
  if (allowPrivateUrls) return parsed;

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(hostname) !== 0) {
    if (isPrivateIp(hostname)) {
      throw new UrlValidationError(
        `Blocked private/loopback IP address "${hostname}".`
      );
    }
    return parsed;
  }

  try {
    const records = await lookupFn(hostname, { all: true, verbatim: true });
    if (!records.length) {
      throw new UrlValidationError(`Hostname "${hostname}" could not be resolved.`);
    }
    for (const record of records) {
      if (isPrivateIp(record.address)) {
        throw new UrlValidationError(
          `Blocked URL because "${hostname}" resolves to private IP ${record.address}.`
        );
      }
    }
  } catch (err) {
    if (err instanceof UrlValidationError) throw err;
    throw new UrlValidationError(
      `DNS resolution failed for "${hostname}": ${err instanceof Error ? err.message : String(err)}`
    );
  }

  return parsed;
}
