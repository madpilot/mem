import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import openapiGlue from 'fastify-openapi-glue';
import type { Kysely } from 'kysely';
import type Provider from 'oidc-provider';
import type { Clock } from '../auth/interactions.js';
import { RequestLimiter } from '../auth/request-limiter.js';
import type { Database } from '../db/schema.js';
import { HybridClock } from '../sync/hlc.js';
import { Authenticator } from './authenticate.js';
import { CategoryService } from './categories.js';
import { TaskService } from './tasks.js';
import { sendProblem } from './problem.js';

export type ApiDependencies = {
  db: Kysely<Database>;
  provider: Provider;
  clock: Clock;
  /** The resource indicator for `/v1`. */
  resource: string;
  resourceMetadataUrl: string;
  requestsPerMinutePerGrant: number;
  authFailuresPerMinute: number;
};

/** The OpenAPI document. Routes, request validation and security requirements all come from it. */
export const OPENAPI_DOCUMENT = fileURLToPath(import.meta.resolve('@mem/api-spec/openapi.yaml'));

// The server's HLC node ID. One server instance writes, so one fixed ID is enough.
const SERVER_NODE = 'server';

/** Registers every `/v1` route from the OpenAPI document. */
export const registerApi = async (app: FastifyInstance, deps: ApiDependencies): Promise<void> => {
  const authenticator = new Authenticator({
    provider: deps.provider,
    resource: deps.resource,
    resourceMetadataUrl: deps.resourceMetadataUrl,
    limiter: new RequestLimiter(deps.requestsPerMinutePerGrant, deps.clock),
    failureLimiter: new RequestLimiter(deps.authFailuresPerMinute, deps.clock),
  });
  const hlc = new HybridClock(SERVER_NODE, deps.clock);
  const categories = new CategoryService(deps.db, authenticator, hlc);
  const tasks = new TaskService(deps.db, authenticator, hlc, deps.clock);

  // Operations not listed here answer 501 until their slice lands.
  const serviceHandlers = {
    listCategories: categories.listCategories.bind(categories),
    createCategory: categories.createCategory.bind(categories),
    updateCategory: categories.updateCategory.bind(categories),
    deleteCategory: categories.deleteCategory.bind(categories),
    getToday: tasks.getToday.bind(tasks),
    listTasks: tasks.listTasks.bind(tasks),
    getTask: tasks.getTask.bind(tasks),
    createTask: tasks.createTask.bind(tasks),
    updateTask: tasks.updateTask.bind(tasks),
    completeTask: tasks.completeTask.bind(tasks),
    reopenTask: tasks.reopenTask.bind(tasks),
    deleteTask: tasks.deleteTask.bind(tasks),
  };

  await app.register(async (api) => {
    api.addHook('onRequest', authenticator.authenticate);
    api.setErrorHandler(sendProblem);
    await api.register(openapiGlue, {
      specification: OPENAPI_DOCUMENT,
      serviceHandlers,
      securityHandlers: authenticator.securityHandlers(),
    });
  });
};
