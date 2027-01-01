import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';

/** Keeps cookies between injected requests, as a browser would. */
export class CookieJar {
  private cookies = new Map<string, string>();

  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  store(setCookie: string | Array<string> | undefined): void {
    const headers = typeof setCookie === 'string' ? [setCookie] : (setCookie ?? []);
    for (const header of headers) {
      const [pair = '', ...attributes] = header.split(';');
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      const expired = attributes.some((attribute) => {
        const [key = '', setting = ''] = attribute.trim().split('=');
        return (
          (key.toLowerCase() === 'expires' && new Date(setting).getTime() < Date.now()) ||
          (key.toLowerCase() === 'max-age' && Number(setting) <= 0)
        );
      });
      if (expired || value === '') {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }
}

/** A private address, so each browser is rate limited on its own unless told to share one. */
export const randomIp = (): string =>
  `10.${String(randomInt(256))}.${String(randomInt(256))}.${String(randomInt(1, 255))}`;

/** A browser session against the app: cookies are kept, and the Host and Origin match the issuer. */
export class Browser {
  readonly jar = new CookieJar();

  constructor(
    private readonly app: FastifyInstance,
    private readonly origin: string,
    readonly ip: string = randomIp(),
    /** Sent with every request, such as a forged `X-Forwarded-For`. */
    private readonly extraHeaders: Record<string, string> = {},
  ) {}

  async request(options: InjectOptions): Promise<LightMyRequestResponse> {
    const response = await this.app.inject({
      remoteAddress: this.ip,
      ...options,
      headers: {
        host: new URL(this.origin).host,
        cookie: this.jar.header(),
        ...this.extraHeaders,
        ...options.headers,
      },
    });
    this.jar.store(response.headers['set-cookie']);
    return response;
  }

  get(url: string): Promise<LightMyRequestResponse> {
    return this.request({ method: 'GET', url: this.path(url) });
  }

  /** Posts a form. Pass `null` as the origin to send none, as a native client does. */
  postForm(url: string, form: Record<string, string>, origin: string | null = this.origin) {
    return this.request({
      method: 'POST',
      url: this.path(url),
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...(origin === null ? {} : { origin }),
      },
      payload: new URLSearchParams(form).toString(),
    });
  }

  /** Posts JSON, as the passkey script does. */
  postJson(url: string, body: unknown) {
    return this.request({
      method: 'POST',
      url: this.path(url),
      headers: { 'content-type': 'application/json', origin: this.origin },
      payload: JSON.stringify(body),
    });
  }

  /** Turns an absolute URL on the app's origin into a path for inject. */
  path(url: string): string {
    const parsed = new URL(url, this.origin);
    return `${parsed.pathname}${parsed.search}`;
  }
}

export const location = (response: LightMyRequestResponse): string => {
  const value = response.headers.location;
  if (typeof value !== 'string') {
    throw new Error(`Expected a redirect, got ${String(response.statusCode)}: ${response.body}`);
  }
  return value;
};

export type Pkce = { verifier: string; challenge: string };

export const pkce = (): Pkce => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

export const formValue = (html: string, name: string): string => {
  const match = new RegExp(`name="${name}" value="([^"]+)"`).exec(html);
  if (match?.[1] === undefined) {
    throw new Error(`No ${name} field in: ${html}`);
  }
  return match[1];
};
