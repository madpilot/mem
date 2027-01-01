import { generateKeyPairSync, verify } from 'node:crypto';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApnsEnvironment, DevicePlatform } from '../src/db/schema.js';
import { Http2ApnsTransport, providerToken } from '../src/push/apns.js';
import type { ApnsCredentials } from '../src/push/apns.js';
import { FakeClock } from './support/server.js';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const credentials: ApnsCredentials = {
  key: privateKey,
  keyId: 'KEY1234567',
  teamId: 'TEAM123456',
  topic: 'au.id.eftos.myles.mem',
};

type Received = {
  path: string;
  headers: http2.IncomingHttpHeaders;
  body: string;
};

const decode = (part: string): unknown => JSON.parse(Buffer.from(part, 'base64url').toString());

describe('the provider token', () => {
  const token = providerToken(credentials, new Date('2027-01-01T00:00:00Z'));
  const [header = '', claims = '', signature = ''] = token.split('.');

  it('names the key and team, and when it was issued', () => {
    expect(decode(header)).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
    expect(decode(claims)).toEqual({ iss: 'TEAM123456', iat: 1798761600 });
  });

  it('carries an ES256 signature that the public key verifies', () => {
    const valid = verify(
      'sha256',
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    );

    expect(valid).toBe(true);
  });
});

describe('the HTTP/2 transport', () => {
  let apns: http2.Http2Server;
  let received: Array<Received>;
  let reply: { status: number; body: string };
  let clock: FakeClock;
  let transport: Http2ApnsTransport;

  beforeEach(async () => {
    received = [];
    reply = { status: 200, body: '' };
    clock = new FakeClock();
    // APNs itself needs TLS; cleartext HTTP/2 exercises the same requests.
    apns = http2.createServer();
    apns.on('stream', (stream, headers) => {
      let body = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => {
        body += chunk;
      });
      stream.on('end', () => {
        received.push({ path: String(headers[':path']), headers, body });
        stream.respond({ ':status': reply.status });
        stream.end(reply.body);
      });
    });
    await new Promise<void>((resolve) => apns.listen(0, '127.0.0.1', resolve));
    const { port } = apns.address() as AddressInfo;
    const origin = `http://127.0.0.1:${String(port)}`;
    transport = new Http2ApnsTransport(credentials, clock.now, {
      [ApnsEnvironment.Sandbox]: origin,
      [ApnsEnvironment.Production]: origin,
    });
  });

  afterEach(async () => {
    transport.close();
    await new Promise((resolve) => apns.close(resolve));
  });

  it('sends a background push for the app', async () => {
    const result = await transport.sendBackground(
      ApnsEnvironment.Sandbox,
      DevicePlatform.Ios,
      'abc123',
    );

    expect(result).toEqual({ status: 200, reason: undefined });
    const [request] = received;
    expect(request?.path).toBe('/3/device/abc123');
    expect(request?.headers).toMatchObject({
      'apns-push-type': 'background',
      'apns-priority': '5',
      'apns-topic': 'au.id.eftos.myles.mem',
    });
    expect(request?.headers.authorization).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(JSON.parse(request?.body ?? '')).toEqual({ aps: { 'content-available': 1 } });
  });

  it("sends a Watch's push to the Watch app", async () => {
    await transport.sendBackground(ApnsEnvironment.Sandbox, DevicePlatform.Watchos, 'abc123');

    expect(received[0]?.headers['apns-topic']).toBe('au.id.eftos.myles.mem.watchkitapp');
  });

  it('passes on the reason APNs gives for a refusal', async () => {
    reply = { status: 400, body: JSON.stringify({ reason: 'BadDeviceToken' }) };

    const result = await transport.sendBackground(
      ApnsEnvironment.Sandbox,
      DevicePlatform.Ios,
      'abc123',
    );

    expect(result).toEqual({ status: 400, reason: 'BadDeviceToken' });
  });

  it('reuses the provider token for 50 minutes, then issues a new one', async () => {
    const tokenSent = () => received.at(-1)?.headers.authorization;
    await transport.sendBackground(ApnsEnvironment.Sandbox, DevicePlatform.Ios, 'a');
    const first = tokenSent();

    clock.advance(49 * 60);
    await transport.sendBackground(ApnsEnvironment.Sandbox, DevicePlatform.Ios, 'b');
    const reused = tokenSent();
    clock.advance(2 * 60);
    await transport.sendBackground(ApnsEnvironment.Sandbox, DevicePlatform.Ios, 'c');

    expect(reused).toBe(first);
    expect(tokenSent()).not.toBe(first);
  });

  it('reconnects after the connection closes', async () => {
    await transport.sendBackground(ApnsEnvironment.Sandbox, DevicePlatform.Ios, 'a');
    transport.close();

    const result = await transport.sendBackground(ApnsEnvironment.Sandbox, DevicePlatform.Ios, 'b');

    expect(result.status).toBe(200);
  });
});
