/** The parts of a WebSocket the live updates use, so tests can stand in for one. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a class implements it
export interface LiveSocket {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  close(): void;
}

export type OpenSocket = (url: string) => LiveSocket;

/** Close codes the stream sends. See `streamChanges` in the OpenAPI document. */
const REVOKED_CLOSE_CODE = 4003;

/** While the stream is down, the lists are refreshed this often instead. */
export const POLL_INTERVAL_MS = 60 * 1000;
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30 * 1000;

export type LiveCallbacks = {
  /** Something changed on the server, or may have while the stream was down. */
  onChange: () => void;
  /** The session was revoked, so reconnecting would only fail. */
  onSignedOut: () => void;
};

/**
 * Keeps the change stream open while the tab is. Each message only says the sequence number moved,
 * so any message means "refresh". While it's down, it polls every minute and keeps retrying the
 * stream, backing off to every 30 seconds.
 */
export class LiveUpdates {
  private socket: LiveSocket | undefined;
  private poll: ReturnType<typeof setInterval> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private stopped = false;

  constructor(
    private readonly open: OpenSocket,
    private readonly url: string,
    private readonly callbacks: LiveCallbacks,
  ) {}

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retry);
    this.stopPolling();
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
  }

  private connect(): void {
    const socket = this.open(this.url);
    this.socket = socket;
    socket.onopen = () => {
      this.failures = 0;
      this.stopPolling();
    };
    // The first message after connecting is the current sequence number, which also catches up
    // on anything missed while the stream was down.
    socket.onmessage = () => {
      this.callbacks.onChange();
    };
    socket.onclose = (event) => {
      if (this.stopped || socket !== this.socket) {
        return;
      }
      this.socket = undefined;
      if (event.code === REVOKED_CLOSE_CODE) {
        this.stop();
        this.callbacks.onSignedOut();
        return;
      }
      this.startPolling();
      const delay = Math.min(FIRST_RETRY_MS * 2 ** this.failures, MAX_RETRY_MS);
      this.failures += 1;
      this.retry = setTimeout(() => {
        this.connect();
      }, delay);
    };
  }

  private startPolling(): void {
    this.poll ??= setInterval(this.callbacks.onChange, POLL_INTERVAL_MS);
  }

  private stopPolling(): void {
    clearInterval(this.poll);
    this.poll = undefined;
  }
}
