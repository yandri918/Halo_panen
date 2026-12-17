import { describe, expect, it } from 'vitest';
import {
  computeTwilioSignature,
  isPrivateOrReservedIp,
  OutboundCallRateLimiter,
  SsrfBlockedError,
  TtlSessionMap,
  validatePublicHttpsUrl,
  verifyDemoPin,
  verifyTwilioSignature,
} from './security.js';

describe('SSRF URL & IP Validator', () => {
  it('identifies private, loopback, link-local, metadata, and reserved IPs', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('172.31.255.254')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.10')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('0.0.0.0')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('fc00::1')).toBe(true);
    expect(isPrivateOrReservedIp('fd12:3456::1')).toBe(true);
    expect(isPrivateOrReservedIp('fe80::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:169.254.169.254')).toBe(true);

    // Public IPs should be allowed
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
    expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false);
    expect(isPrivateOrReservedIp('172.32.0.1')).toBe(false);
    expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
  });

  it('rejects non-HTTPS protocols, credentials, and private/local hostnames', async () => {
    const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

    await expect(
      validatePublicHttpsUrl('http://example.com/prices', publicLookup)
    ).rejects.toThrow(SsrfBlockedError);
    await expect(validatePublicHttpsUrl('file:///etc/passwd', publicLookup)).rejects.toThrow(
      SsrfBlockedError
    );
    await expect(
      validatePublicHttpsUrl('https://user:pass@example.com/prices', publicLookup)
    ).rejects.toThrow(SsrfBlockedError);
    await expect(validatePublicHttpsUrl('https://localhost/admin', publicLookup)).rejects.toThrow(
      SsrfBlockedError
    );
    await expect(
      validatePublicHttpsUrl('https://db.service.internal/metrics', publicLookup)
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      validatePublicHttpsUrl('https://printer.local/status', publicLookup)
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      validatePublicHttpsUrl('https://169.254.169.254/latest/meta-data/', publicLookup)
    ).rejects.toThrow(SsrfBlockedError);
    await expect(validatePublicHttpsUrl('https://[::1]/secret', publicLookup)).rejects.toThrow(
      SsrfBlockedError
    );
  });

  it('blocks DNS rebinding or hostnames resolving to any private IP', async () => {
    const mixedLookup = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.2', family: 4 },
    ];

    await expect(
      validatePublicHttpsUrl('https://rebind.example.com/data', mixedLookup)
    ).rejects.toThrow(SsrfBlockedError);
  });

  it('allows valid public HTTPS URLs resolving exclusively to public IPs', async () => {
    const publicLookup = async () => [{ address: '103.23.103.5', family: 4 }];
    const parsed = await validatePublicHttpsUrl(
      'https://siskaperbapo.jatimprov.go.id/',
      publicLookup
    );
    expect(parsed.hostname).toBe('siskaperbapo.jatimprov.go.id');
  });
});

describe('Twilio Webhook Signature Verification', () => {
  const authToken = '12345';
  const url = 'https://mycompany.com/myapp.php?foo=1&bar=2';
  const params = {
    CallSid: 'CA1234567890ABCDE',
    Caller: '+14158675309',
    Digits: '1234',
    From: '+14158675309',
    To: '+18005551212',
  };

  it('matches Twilio official HMAC-SHA1 signature specification', () => {
    // Official Twilio docs test vector
    const expected = 'RSOYDt4T1cUTdK1PDd93/VVr8B8=';
    expect(computeTwilioSignature(url, params, authToken)).toBe(expected);
    expect(verifyTwilioSignature(url, params, authToken, expected)).toBe(true);
  });

  it('rejects missing, tampered, or wrong-token signatures', () => {
    const validSig = computeTwilioSignature(url, params, authToken);
    expect(verifyTwilioSignature(url, params, authToken, undefined)).toBe(false);
    expect(verifyTwilioSignature(url, params, authToken, 'invalid-sig')).toBe(false);
    expect(verifyTwilioSignature(url, { ...params, Digits: '9999' }, authToken, validSig)).toBe(
      false
    );
    expect(verifyTwilioSignature(url, params, 'wrong-token', validSig)).toBe(false);
  });
});

describe('OutboundCallRateLimiter & Demo PIN', () => {
  it('enforces per-IP limit and resets after window expiry', () => {
    const limiter = new OutboundCallRateLimiter({
      perIpLimit: 3,
      ipWindowMs: 15 * 60 * 1000,
      dailyCap: 25,
    });

    const t0 = 1_700_000_000_000;
    expect(limiter.checkAndConsume('203.0.113.10', t0).allowed).toBe(true);
    expect(limiter.checkAndConsume('203.0.113.10', t0 + 1000).allowed).toBe(true);
    expect(limiter.checkAndConsume('203.0.113.10', t0 + 2000).allowed).toBe(true);

    const blocked = limiter.checkAndConsume('203.0.113.10', t0 + 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe('IP_LIMIT');
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    // Different IP is still allowed
    expect(limiter.checkAndConsume('203.0.113.11', t0 + 3000).allowed).toBe(true);

    // Original IP allowed again after 15-minute window
    expect(limiter.checkAndConsume('203.0.113.10', t0 + 15 * 60 * 1000 + 1).allowed).toBe(true);
  });

  it('enforces global daily cap across different IPs', () => {
    const limiter = new OutboundCallRateLimiter({
      perIpLimit: 3,
      dailyCap: 4,
      dailyWindowMs: 24 * 60 * 60 * 1000,
    });

    const t0 = 1_700_000_000_000;
    expect(limiter.checkAndConsume('198.51.100.1', t0).allowed).toBe(true);
    expect(limiter.checkAndConsume('198.51.100.2', t0 + 1000).allowed).toBe(true);
    expect(limiter.checkAndConsume('198.51.100.3', t0 + 2000).allowed).toBe(true);
    expect(limiter.checkAndConsume('198.51.100.4', t0 + 3000).allowed).toBe(true);

    const capped = limiter.checkAndConsume('198.51.100.5', t0 + 4000);
    expect(capped.allowed).toBe(false);
    expect(capped.reason).toBe('DAILY_CAP');
  });

  it('verifies optional OUTBOUND_DEMO_PIN safely', () => {
    expect(verifyDemoPin(undefined, undefined)).toBe(true);
    expect(verifyDemoPin('', '')).toBe(true);
    expect(verifyDemoPin('2026-halo', '2026-halo')).toBe(true);
    expect(verifyDemoPin('2026-halo', 'wrong-pin')).toBe(false);
    expect(verifyDemoPin('2026-halo', undefined)).toBe(false);
  });
});

describe('TtlSessionMap', () => {
  it('evicts idle sessions past TTL and enforces max size', () => {
    const map = new TtlSessionMap<string>(1000, 2);
    map.set('a', 'val-a', 100);
    map.set('b', 'val-b', 200);
    expect(map.get('a', 500)).toBe('val-a');

    // Adding 'c' evicts LRU ('b') because 'a' was just accessed
    map.set('c', 'val-c', 600);
    expect(map.size).toBe(2);
    expect(map.get('b', 650)).toBeUndefined();
    expect(map.get('a', 650)).toBe('val-a');

    // Idle past TTL expires
    expect(map.get('a', 2000)).toBeUndefined();
  });
});
