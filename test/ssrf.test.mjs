import assert from 'node:assert/strict';
import test from 'node:test';
import { isPrivateOrBlockedIp, validatePublicUrl, validatePublicUrlSync } from '../src/utils/ssrf.mjs';

test('SSRF blocks localhost, loopback, link-local metadata, private RFC1918, and non-HTTP schemes', () => {
  const blockedInputs = [
    'http://localhost:8080',
    'https://localhost/admin',
    'http://sub.localhost',
    'http://127.0.0.1',
    'http://127.0.0.1:3000/secret',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://10.0.0.1/internal',
    'http://172.16.5.4/panel',
    'http://192.168.1.1/router',
    'http://100.64.0.1/cgnat',
    'http://0.0.0.0/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://service.internal/api',
    'http://printer.local',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'ftp://example.com/file',
    'https://user:pass@linear.app',
    'https://linear.app:8443/pricing',
    'http://8.8.8.8',
  ];

  for (const input of blockedInputs) {
    assert.throws(
      () => validatePublicUrlSync(input),
      `Expected SSRF guard to reject "${input}"`
    );
  }
});

test('SSRF allows clean public domains and normalizes missing https:// prefix', () => {
  const linear = validatePublicUrlSync('linear.app');
  assert.equal(linear.url, 'https://linear.app/');
  assert.equal(linear.domain, 'linear.app');

  const vercel = validatePublicUrlSync('https://www.vercel.com/pricing#enterprise');
  assert.equal(vercel.url, 'https://www.vercel.com/pricing');
  assert.equal(vercel.domain, 'vercel.com');
  assert.equal(vercel.pathname, '/pricing');
});

test('SSRF DNS check blocks domains that resolve to private/metadata IPs (DNS rebinding guard)', async () => {
  const fakePrivateLookup = async () => [{ address: '169.254.169.254', family: 4 }];
  await assert.rejects(
    () => validatePublicUrl('https://evil-rebind.example.com', { resolveDns: true, lookupFn: fakePrivateLookup }),
    /private or reserved IP/i
  );

  const fakeIpv6MappedLookup = async () => [{ address: '::ffff:127.0.0.1', family: 6 }];
  await assert.rejects(
    () => validatePublicUrl('https://evil-v6.example.com', { resolveDns: true, lookupFn: fakeIpv6MappedLookup }),
    /private or reserved IP/i
  );

  const fakePublicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const ok = await validatePublicUrl('https://example.com/pricing', {
    resolveDns: true,
    lookupFn: fakePublicLookup,
  });
  assert.equal(ok.domain, 'example.com');
});

test('isPrivateOrBlockedIp classifies IPv4 and IPv6 ranges accurately', () => {
  assert.equal(isPrivateOrBlockedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrBlockedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrBlockedIp('10.24.0.9'), true);
  assert.equal(isPrivateOrBlockedIp('172.20.1.5'), true);
  assert.equal(isPrivateOrBlockedIp('192.168.0.10'), true);
  assert.equal(isPrivateOrBlockedIp('::1'), true);
  assert.equal(isPrivateOrBlockedIp('fe80::1'), true);
  assert.equal(isPrivateOrBlockedIp('fc00::1234'), true);
  assert.equal(isPrivateOrBlockedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrBlockedIp('1.1.1.1'), false);
  assert.equal(isPrivateOrBlockedIp('93.184.216.34'), false);
  assert.equal(isPrivateOrBlockedIp('2606:2800:220:1:248:1893:25c8:1946'), false);
});
