import { sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import http2 from 'node:http2';
import type { ClientHttp2Session } from 'node:http2';
import { ApnsEnvironment, DevicePlatform } from '../db/schema.js';
import type { Clock } from '../auth/interactions.js';

/** The credentials for APNs token-based authentication. */
export type ApnsCredentials = {
  /** The `.p8` signing key from the Apple developer account. */
  key: KeyObject;
  keyId: string;
  teamId: string;
  /** The iPhone app's bundle ID. The Watch app's is this with `.watchkitapp` appended. */
  topic: string;
};

/** What APNs said about one notification. */
export type ApnsResult = {
  status: number;
  /** The `reason` from the error body, such as `BadDeviceToken`. */
  reason: string | undefined;
};

/** Sends a background notification to one device token. */
export type ApnsTransport = {
  sendBackground(
    environment: ApnsEnvironment,
    platform: DevicePlatform,
    token: string,
  ): Promise<ApnsResult>;
  close(): void;
};

export const APNS_ORIGINS: Record<ApnsEnvironment, string> = {
  [ApnsEnvironment.Production]: 'https://api.push.apple.com',
  [ApnsEnvironment.Sandbox]: 'https://api.sandbox.push.apple.com',
};

// APNs refuses a provider token older than an hour, and throttles one refreshed more often than
// every 20 minutes.
const TOKEN_LIFETIME_MS = 50 * 60 * 1000;

const base64Url = (value: string | Buffer): string => Buffer.from(value).toString('base64url');

/** An ES256 provider token (JWT) for APNs. */
export const providerToken = (credentials: ApnsCredentials, issuedAt: Date): string => {
  const header = base64Url(JSON.stringify({ alg: 'ES256', kid: credentials.keyId }));
  const claims = base64Url(
    JSON.stringify({ iss: credentials.teamId, iat: Math.floor(issuedAt.getTime() / 1000) }),
  );
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), {
    key: credentials.key,
    // JWS wants the raw r||s pair, not the DER encoding Node uses by default.
    dsaEncoding: 'ieee-p1363',
  });
  return `${header}.${claims}.${base64Url(signature)}`;
};

type CachedToken = {
  value: string;
  issuedAt: number;
};

/** APNs over HTTP/2, keeping one connection open per environment. */
export class Http2ApnsTransport implements ApnsTransport {
  private readonly sessions = new Map<ApnsEnvironment, ClientHttp2Session>();
  private token: CachedToken | undefined;

  constructor(
    private readonly credentials: ApnsCredentials,
    private readonly clock: Clock,
    private readonly origins: Record<ApnsEnvironment, string> = APNS_ORIGINS,
  ) {}

  async sendBackground(
    environment: ApnsEnvironment,
    platform: DevicePlatform,
    token: string,
  ): Promise<ApnsResult> {
    const session = this.session(environment);
    const request = session.request({
      ':method': 'POST',
      ':path': `/3/device/${token}`,
      authorization: `bearer ${this.currentToken()}`,
      'apns-push-type': 'background',
      // Background pushes must use priority 5; APNs rejects 10 for them.
      'apns-priority': '5',
      'apns-topic': this.topic(platform),
      // A newer push replaces one still waiting on a device that's offline: it only says
      // "something changed", so one is as good as many.
      'apns-collapse-id': 'sync',
      'content-type': 'application/json',
    });
    request.end(JSON.stringify({ aps: { 'content-available': 1 } }));
    return new Promise((resolve, reject) => {
      let status = 0;
      let body = '';
      request.setEncoding('utf8');
      request.on('response', (headers) => {
        status = Number(headers[':status']);
      });
      request.on('data', (chunk: string) => {
        body += chunk;
      });
      request.on('end', () => {
        resolve({ status, reason: reasonOf(body) });
      });
      request.on('error', reject);
    });
  }

  close(): void {
    for (const session of this.sessions.values()) {
      session.close();
    }
    this.sessions.clear();
  }

  private session(environment: ApnsEnvironment): ClientHttp2Session {
    const existing = this.sessions.get(environment);
    if (existing !== undefined && !existing.closed && !existing.destroyed) {
      return existing;
    }
    const session = http2.connect(this.origins[environment]);
    const forget = () => {
      if (this.sessions.get(environment) === session) {
        this.sessions.delete(environment);
      }
    };
    // A failed or closed connection is replaced on the next send.
    session.on('error', forget);
    session.on('goaway', forget);
    session.on('close', forget);
    // Idle connections shouldn't keep the process alive at shutdown.
    session.unref();
    this.sessions.set(environment, session);
    return session;
  }

  // APNs only delivers to a token under the bundle ID of the app that registered it, and the Watch
  // app is a bundle of its own.
  private topic(platform: DevicePlatform): string {
    switch (platform) {
      case DevicePlatform.Ios:
        return this.credentials.topic;
      case DevicePlatform.Watchos:
        return `${this.credentials.topic}.watchkitapp`;
    }
  }

  private currentToken(): string {
    const now = this.clock();
    if (this.token === undefined || now.getTime() - this.token.issuedAt > TOKEN_LIFETIME_MS) {
      this.token = { value: providerToken(this.credentials, now), issuedAt: now.getTime() };
    }
    return this.token.value;
  }
}

const reasonOf = (body: string): string | undefined => {
  if (body === '') {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed === 'object' && parsed !== null && 'reason' in parsed) {
      return typeof parsed.reason === 'string' ? parsed.reason : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
};
