/** A request the fake server received. */
export type ReceivedRequest = {
  method: string;
  path: string;
  query: URLSearchParams;
  authorization: string | null;
  /** A form body as an object, a JSON body as parsed, or `undefined`. */
  body: unknown;
};

export type FakeResponse = {
  status: number;
  body: unknown;
};

type Handler = (request: ReceivedRequest) => FakeResponse;

const readBody = async (request: Request): Promise<unknown> => {
  const text = await request.text();
  if (text === '') {
    return undefined;
  }
  if ((request.headers.get('content-type') ?? '').includes('x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  return JSON.parse(text);
};

/** Answers the CLI's requests from handlers each test sets up, and records every request. */
export class FakeMemServer {
  readonly requests: Array<ReceivedRequest> = [];
  private readonly handlers = new Map<string, Handler>();

  constructor(readonly origin = 'https://mem.test') {}

  on(method: string, path: string, handler: Handler): this {
    this.handlers.set(`${method} ${path}`, handler);
    return this;
  }

  /** Answers `method path` with one response after another, repeating the last. */
  sequence(method: string, path: string, responses: Array<FakeResponse>): this {
    let next = 0;
    return this.on(method, path, () => {
      const response = responses[Math.min(next, responses.length - 1)] ?? { status: 500, body: {} };
      next += 1;
      return response;
    });
  }

  requestsTo(method: string, path: string): Array<ReceivedRequest> {
    return this.requests.filter((request) => request.method === method && request.path === path);
  }

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const received: ReceivedRequest = {
      method: request.method,
      path: url.pathname,
      query: url.searchParams,
      authorization: request.headers.get('authorization'),
      body: await readBody(request),
    };
    this.requests.push(received);
    const handler = this.handlers.get(`${request.method} ${url.pathname}`);
    const { status, body } =
      handler === undefined
        ? { status: 404, body: { type: 'about:blank', title: 'Not Found', status: 404 } }
        : handler(received);
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  };
}
