import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';
import { contractViolations } from './contract.js';
import { randomIp } from './http.js';

export type ApiRequest = {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  url: string;
  body?: unknown;
};

/**
 * Calls the API with a bearer token, and fails the test if the response breaks the OpenAPI
 * contract, so every behaviour test is also a contract test.
 */
export class ApiClient {
  constructor(
    private readonly app: FastifyInstance,
    private readonly accessToken: string | null,
    private readonly ip: string = randomIp(),
  ) {}

  async call(operationId: string, request: ApiRequest): Promise<LightMyRequestResponse> {
    const headers: Record<string, string> = {};
    if (this.accessToken !== null) {
      headers.authorization = `Bearer ${this.accessToken}`;
    }
    if (request.body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    const response = await this.app.inject({
      method: request.method,
      url: request.url,
      remoteAddress: this.ip,
      headers,
      ...(request.body === undefined ? {} : { payload: JSON.stringify(request.body) }),
    });
    expect(
      contractViolations(operationId, response),
      `${request.method} ${request.url} answered ${String(response.statusCode)}: ${response.body}`,
    ).toEqual([]);
    return response;
  }
}
