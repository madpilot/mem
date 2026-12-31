import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { STATUS_CODES } from 'node:http';

/**
 * An error the API reports to the client as `application/problem+json` (RFC 9457). Its message
 * becomes the problem's `detail`, so it must be safe to show.
 */
export class ApiError extends Error {
  override name = 'ApiError';

  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

export const notFound = (what: string): ApiError => new ApiError(404, `No ${what} with that ID.`);

export const conflict = (detail: string): ApiError => new ApiError(409, detail);

export const badRequest = (detail: string): ApiError => new ApiError(400, detail);

const isFastifyError = (error: unknown): error is FastifyError =>
  error instanceof Error && 'statusCode' in error;

// fastify-openapi-glue wraps every failed security handler in one error and keeps each original in
// `errors`. The handler's own ApiError carries the right status and headers.
const unwrap = (error: unknown): unknown => {
  if (error instanceof Error && 'errors' in error && Array.isArray(error.errors)) {
    const inner: Array<unknown> = error.errors;
    return inner.find((candidate) => candidate instanceof ApiError) ?? error;
  }
  return error;
};

const problemFor = (error: unknown): ApiError => {
  const unwrapped = unwrap(error);
  if (unwrapped instanceof ApiError) {
    return unwrapped;
  }
  if (isFastifyError(unwrapped) && unwrapped.validation !== undefined) {
    return badRequest(unwrapped.message);
  }
  const status = isFastifyError(unwrapped) ? unwrapped.statusCode : undefined;
  if (status !== undefined && status >= 400 && status < 500) {
    return new ApiError(status, unwrapped instanceof Error ? unwrapped.message : 'Bad request.');
  }
  return new ApiError(500, 'Something went wrong on the server.');
};

/** Sends every API error as problem details, hiding the details of server faults. */
export const sendProblem = (error: unknown, request: FastifyRequest, reply: FastifyReply) => {
  const problem = problemFor(error);
  if (problem.status >= 500) {
    request.log.error({ err: error }, 'API request failed');
  }
  return reply
    .code(problem.status)
    .headers(problem.headers)
    .type('application/problem+json')
    .send({
      type: 'about:blank',
      title: STATUS_CODES[problem.status] ?? 'Error',
      status: problem.status,
      detail: problem.message,
    });
};
