import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import type { LightMyRequestResponse } from 'fastify';
import { parse } from 'yaml';
import { OPENAPI_DOCUMENT } from '../../src/api/register.js';

const DOCUMENT_ID = 'openapi';

type Operation = {
  pointer: string;
  responses: Record<string, unknown>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const escapePointer = (segment: string): string =>
  segment.replaceAll('~', '~0').replaceAll('/', '~1');

const document: unknown = parse(readFileSync(OPENAPI_DOCUMENT, 'utf8'));
if (!isRecord(document) || !isRecord(document.paths)) {
  throw new Error('The OpenAPI document has no paths.');
}
const { paths } = document;

const ajv = new Ajv2020({ strict: false, allErrors: true, validateSchema: false });
formats.default(ajv);
ajv.addSchema({ ...document, $id: DOCUMENT_ID });

const operations = new Map<string, Operation>();
for (const [path, item] of Object.entries(paths)) {
  if (!isRecord(item)) {
    continue;
  }
  for (const [method, operation] of Object.entries(item)) {
    if (isRecord(operation) && typeof operation.operationId === 'string') {
      operations.set(operation.operationId, {
        pointer: `/paths/${escapePointer(path)}/${method}`,
        responses: isRecord(operation.responses) ? operation.responses : {},
      });
    }
  }
}

// A response is either inline or a $ref to components/responses.
const responsePointer = (operation: Operation, status: string): string | undefined => {
  const response = operation.responses[status];
  if (!isRecord(response)) {
    return undefined;
  }
  if (typeof response.$ref === 'string') {
    return response.$ref.slice(1);
  }
  return `${operation.pointer}/responses/${status}`;
};

/**
 * Checks a response against the OpenAPI document: its status must be documented for the
 * operation, and its body must match the schema for its content type. Returns the problems found.
 */
export const contractViolations = (
  operationId: string,
  response: LightMyRequestResponse,
): Array<string> => {
  const operation = operations.get(operationId);
  if (operation === undefined) {
    return [`${operationId} is not in the OpenAPI document`];
  }
  const status = String(response.statusCode);
  const pointer = responsePointer(operation, status);
  if (pointer === undefined) {
    return [`${operationId} does not document a ${status} response`];
  }
  if (response.body === '') {
    return [];
  }

  const contentType = (response.headers['content-type'] ?? '').split(';')[0] ?? '';
  const validate = ajv.getSchema(
    `${DOCUMENT_ID}#${pointer}/content/${escapePointer(contentType)}/schema`,
  );
  if (validate === undefined) {
    return [`${operationId} ${status} does not document ${contentType} content`];
  }
  if (validate(response.json())) {
    return [];
  }
  return (validate.errors ?? []).map((error) => `${error.instancePath} ${error.message ?? ''}`);
};
