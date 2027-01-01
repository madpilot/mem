import { fileURLToPath } from 'node:url';
import websocket from '@fastify/websocket';
import type { FastifyInstance } from 'fastify';
import openapiGlue from 'fastify-openapi-glue';
import type { Kysely } from 'kysely';
import type Provider from 'oidc-provider';
import type { Clock } from '../auth/interactions.js';
import { RequestLimiter } from '../auth/request-limiter.js';
import type { Database } from '../db/schema.js';
import type { WebSessions } from '../auth/web-session.js';
import { HybridClock } from '../sync/hlc.js';
import { AccountService } from './account.js';
import { Authenticator } from './authenticate.js';
import type { Relay } from './authenticate.js';
import { AlarmService } from './alarms.js';
import { CategoryService } from './categories.js';
import { DeviceService } from './devices.js';
import { FocusProfileService } from './focus-profiles.js';
import { PlaceService } from './places.js';
import type { ChangeFeed } from '../sync/change-listener.js';
import { SyncService } from '../sync/service.js';
import { ChangeStream, STREAM_PATH } from '../sync/stream.js';
import type { StreamOptions } from '../sync/stream.js';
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
  changes: ChangeFeed;
  stream: StreamOptions;
  sessions: WebSessions;
  /** The app's own origin, which web session writes must come from. */
  origin: string;
  /** Lets the MCP endpoint call the API with its own tokens. */
  relay: Relay;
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
    sessions: deps.sessions,
    origin: deps.origin,
    relay: deps.relay,
  });
  const hlc = new HybridClock(SERVER_NODE, deps.clock);
  const categories = new CategoryService(deps.db, authenticator, hlc);
  const tasks = new TaskService(deps.db, authenticator, hlc, deps.clock);
  const alarms = new AlarmService(deps.db, authenticator, hlc, deps.clock);
  const places = new PlaceService(deps.db, authenticator, hlc, deps.clock);
  const focusProfiles = new FocusProfileService(deps.db, authenticator, hlc, deps.clock);
  const sync = new SyncService(deps.db, authenticator, hlc, deps.clock);
  const stream = new ChangeStream(deps.db, authenticator, deps.changes, deps.stream);
  const devices = new DeviceService(deps.db, authenticator);
  const account = new AccountService(deps.db, authenticator, deps.provider, deps.clock);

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
    createAlarm: alarms.createAlarm.bind(alarms),
    updateAlarm: alarms.updateAlarm.bind(alarms),
    snoozeAlarm: alarms.snoozeAlarm.bind(alarms),
    deleteAlarm: alarms.deleteAlarm.bind(alarms),
    listPlaces: places.listPlaces.bind(places),
    createPlace: places.createPlace.bind(places),
    updatePlace: places.updatePlace.bind(places),
    deletePlace: places.deletePlace.bind(places),
    listFocusProfiles: focusProfiles.listFocusProfiles.bind(focusProfiles),
    createFocusProfile: focusProfiles.createFocusProfile.bind(focusProfiles),
    updateFocusProfile: focusProfiles.updateFocusProfile.bind(focusProfiles),
    deleteFocusProfile: focusProfiles.deleteFocusProfile.bind(focusProfiles),
    pullChanges: sync.pullChanges.bind(sync),
    pushChanges: sync.pushChanges.bind(sync),
    streamChanges: stream.refuseHttp.bind(stream),
    registerDevice: devices.registerDevice.bind(devices),
    unregisterDevice: devices.unregisterDevice.bind(devices),
    listGrants: account.listGrants.bind(account),
    revokeGrant: account.revokeGrant.bind(account),
    listAuditEvents: account.listAuditEvents.bind(account),
    listPasskeys: account.listPasskeys.bind(account),
  };

  await app.register(async (api) => {
    api.setErrorHandler(sendProblem);
    // The glue can't mark a route as a WebSocket, so this does as it's added. It must come before
    // the websocket plugin's own onRoute hook, which reads wsHandler.
    api.addHook('onRoute', (route) => {
      if (route.url === STREAM_PATH) {
        route.wsHandler = stream.open.bind(stream);
      }
    });
    // Clients never send data on the stream, so a large frame is only ever an attack.
    await api.register(websocket, { options: { maxPayload: 1024 } });
    // After the websocket plugin: its onRequest hook marks upgrade requests, and only a marked
    // request has its socket closed when authentication refuses it.
    api.addHook('onRequest', authenticator.authenticate);
    await api.register(openapiGlue, {
      specification: OPENAPI_DOCUMENT,
      serviceHandlers,
      securityHandlers: authenticator.securityHandlers(),
    });
  });
};
