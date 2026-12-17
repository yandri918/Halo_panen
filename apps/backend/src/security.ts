import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export interface DnsAddress {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<DnsAddress[]>;

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && parts[2] === 2) return true; // 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // multicast & reserved (224.0.0.0/4, 240.0.0.0/4)
  return false;
}

function isPrivateIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().split('%')[0] ?? '';
  if (!ip) return true;
  if (ip === '::' || ip === '::1' || ip === '0:0:0:0:0:0:0:0' || ip === '0:0:0:0:0:0:0:1') {
    return true;
  }

  // IPv4-mapped IPv6 dotted form: ::ffff:127.0.0.1
  const v4MappedDotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4MappedDotted?.[1]) {
    return isPrivateIpv4(v4MappedDotted[1]);
  }

  // IPv4-mapped IPv6 hex form: ::ffff:7f00:1
  const v4MappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (v4MappedHex?.[1] && v4MappedHex[2]) {
    const hi = parseInt(v4MappedHex[1], 16);
    const lo = parseInt(v4MappedHex[2], 16);
    const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isPrivateIpv4(dotted);
  }

  // Unique local fc00::/7 (fc00..fdff)
  if (/^f[cd][0-9a-f]{2}:/i.test(ip) || /^f[cd][0-9a-f]{2}$/i.test(ip)) {
    return true;
  }
  // Link-local fe80::/10 (fe80..febf)
  if (/^fe[89ab][0-9a-f]:/i.test(ip)) {
    return true;
  }
  // Deprecated site-local fec0::/10
  if (/^fe[cdef][0-9a-f]:/i.test(ip)) {
    return true;
  }
  // Multicast ff00::/8
  if (/^ff[0-9a-f]{2}:/i.test(ip)) {
    return true;
  }

  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(cleaned);
  if (version === 4) return isPrivateIpv4(cleaned);
  if (version === 6) return isPrivateIpv6(cleaned);
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '');
  if (!normalized) return true;
  if (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal') ||
    normalized === '0.0.0.0' ||
    normalized === '::1' ||
    normalized === '::' ||
    normalized === 'metadata.google.internal'
  ) {
    return true;
  }
  return false;
}

/**
 * Strictly validates that a URL uses HTTPS, has no embedded credentials,
 * does not target private/loopback/link-local/metadata hostnames, and
 * resolves exclusively to public IP addresses.
 */
export async function validatePublicHttpsUrl(
  rawUrl: string,
  lookupFn: DnsLookupFn = defaultDnsLookup
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError('URL tidak valid.');
  }

  if (parsed.protocol !== 'https:') {
    throw new SsrfBlockedError('Hanya protokol HTTPS yang diizinkan untuk sinkronisasi harga.');
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('URL tidak boleh mengandung kredensial (username/password).');
  }

  const rawHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(rawHost)) {
    throw new SsrfBlockedError(`Host tidak diizinkan (private/local): ${rawHost}`);
  }

  if (net.isIP(rawHost) !== 0) {
    if (isPrivateOrReservedIp(rawHost)) {
      throw new SsrfBlockedError(`Alamat IP private/loopback/reserved tidak diizinkan: ${rawHost}`);
    }
    return parsed;
  }

  let addresses: DnsAddress[];
  try {
    addresses = await lookupFn(rawHost);
  } catch {
    throw new SsrfBlockedError(`Gagal melakukan resolusi DNS untuk host: ${rawHost}`);
  }

  if (!addresses || addresses.length === 0) {
    throw new SsrfBlockedError(`Tidak ada alamat IP yang ditemukan untuk host: ${rawHost}`);
  }

  for (const entry of addresses) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new SsrfBlockedError(
        `Host ${rawHost} mengarah ke alamat IP private/reserved yang diblokir.`
      );
    }
  }

  return parsed;
}

/**
 * Computes Twilio's X-Twilio-Signature HMAC-SHA1 header per official Twilio spec:
 * URL + sorted form parameter key/value pairs concatenated, signed with authToken, base64-encoded.
 */
export function computeTwilioSignature(
  fullUrl: string,
  params: Record<string, string | undefined>,
  authToken: string
): string {
  const sortedKeys = Object.keys(params).sort();
  let data = fullUrl;
  for (const key of sortedKeys) {
    data += key + (params[key] ?? '');
  }
  return crypto.createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

export function verifyTwilioSignature(
  fullUrl: string,
  params: Record<string, string | undefined>,
  authToken: string,
  providedSignature: string | undefined
): boolean {
  if (!providedSignature || !authToken) return false;
  const expected = computeTwilioSignature(fullUrl, params, authToken);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(providedSignature.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function shouldVerifyTwilioSignature(): boolean {
  return (
    process.env.NODE_ENV === 'production' &&
    Boolean(process.env.TWILIO_AUTH_TOKEN) &&
    process.env.SKIP_TWILIO_SIGNATURE_CHECK !== 'true'
  );
}

export function verifyDemoPin(
  configuredPin: string | undefined,
  providedPin: string | undefined
): boolean {
  const expected = configuredPin?.trim();
  if (!expected) return true;
  const actual = providedPin?.trim();
  if (!actual) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(actual, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export interface RateLimitResult {
  allowed: boolean;
  reason?: 'IP_LIMIT' | 'DAILY_CAP';
  retryAfterSeconds?: number;
  message?: string;
}

export class OutboundCallRateLimiter {
  private readonly perIpLimit: number;
  private readonly ipWindowMs: number;
  private readonly dailyCap: number;
  private readonly dailyWindowMs: number;
  private readonly ipHits = new Map<string, number[]>();
  private globalHits: number[] = [];

  constructor(options?: {
    perIpLimit?: number;
    ipWindowMs?: number;
    dailyCap?: number;
    dailyWindowMs?: number;
  }) {
    this.perIpLimit = Math.max(1, options?.perIpLimit ?? 3);
    this.ipWindowMs = options?.ipWindowMs ?? 15 * 60 * 1000;
    this.dailyCap = Math.max(1, options?.dailyCap ?? 25);
    this.dailyWindowMs = options?.dailyWindowMs ?? 24 * 60 * 60 * 1000;
  }

  checkAndConsume(ip: string, nowMs = Date.now()): RateLimitResult {
    const key = ip.trim() || 'unknown';

    // Prune global hits outside the 24-hour sliding window
    this.globalHits = this.globalHits.filter((ts) => nowMs - ts < this.dailyWindowMs);
    if (this.globalHits.length >= this.dailyCap) {
      const oldest = this.globalHits[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.dailyWindowMs - nowMs) / 1000));
      return {
        allowed: false,
        reason: 'DAILY_CAP',
        retryAfterSeconds,
        message: `Batas harian panggilan keluar demo tercapai (${this.dailyCap} panggilan/24 jam). Gunakan simulator chat. / Daily outbound demo call cap reached (${this.dailyCap}/24h). Please use the chat simulator.`,
      };
    }

    // Prune per-IP hits outside the 15-minute sliding window
    const existing = (this.ipHits.get(key) ?? []).filter((ts) => nowMs - ts < this.ipWindowMs);
    if (existing.length >= this.perIpLimit) {
      this.ipHits.set(key, existing);
      const oldest = existing[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.ipWindowMs - nowMs) / 1000));
      return {
        allowed: false,
        reason: 'IP_LIMIT',
        retryAfterSeconds,
        message: `Terlalu banyak permintaan panggilan keluar (maks ${this.perIpLimit} kali per 15 menit). Coba lagi nanti. / Outbound call rate limit exceeded (max ${this.perIpLimit} calls per 15 minutes). Please try again later.`,
      };
    }

    existing.push(nowMs);
    this.ipHits.set(key, existing);
    this.globalHits.push(nowMs);

    // Opportunistic cleanup of stale IP buckets to keep memory bounded
    if (this.ipHits.size > 500) {
      for (const [k, timestamps] of this.ipHits.entries()) {
        const fresh = timestamps.filter((ts) => nowMs - ts < this.ipWindowMs);
        if (fresh.length === 0) {
          this.ipHits.delete(k);
        } else {
          this.ipHits.set(k, fresh);
        }
      }
    }

    return { allowed: true };
  }

  reset(): void {
    this.ipHits.clear();
    this.globalHits = [];
  }
}

/**
 * Bounded in-memory session map with idle TTL eviction and LRU max-size cap.
 */
export class TtlSessionMap<T> {
  private readonly entries = new Map<string, { value: T; lastAccessedMs: number }>();
  private readonly ttlMs: number;
  private readonly maxSize: number;

  constructor(ttlMs = 30 * 60 * 1000, maxSize = 500) {
    this.ttlMs = ttlMs;
    this.maxSize = maxSize;
  }

  get(key: string, nowMs = Date.now()): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (nowMs - entry.lastAccessedMs > this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh recency (re-insert for Map insertion-order LRU)
    this.entries.delete(key);
    this.entries.set(key, { value: entry.value, lastAccessedMs: nowMs });
    return entry.value;
  }

  set(key: string, value: T, nowMs = Date.now()): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxSize) {
      this.pruneExpired(nowMs);
      while (this.entries.size >= this.maxSize) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey === undefined) break;
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, { value, lastAccessedMs: nowMs });
  }

  pruneExpired(nowMs = Date.now()): number {
    let removed = 0;
    for (const [key, entry] of this.entries.entries()) {
      if (nowMs - entry.lastAccessedMs > this.ttlMs) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
