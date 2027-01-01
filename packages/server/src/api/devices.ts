import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Kysely, Selectable } from 'kysely';
import { ApnsEnvironment, DevicePlatform } from '../db/schema.js';
import type { Database, PushDevicesTable } from '../db/schema.js';
import type { Authenticator } from './authenticate.js';
import type { components } from './generated/schema.js';
import { notFound } from './problem.js';

type Schemas = components['schemas'];
type Device = Schemas['Device'];
type DeviceRow = Selectable<PushDevicesTable>;
type IdParams = { id: string };
type RegisterRequest = FastifyRequest<{ Body: Schemas['DeviceCreate'] }>;

const toPlatform = (platform: Schemas['DevicePlatform']): DevicePlatform => {
  switch (platform) {
    case 'ios':
      return DevicePlatform.Ios;
    case 'watchos':
      return DevicePlatform.Watchos;
  }
};

const toEnvironment = (environment: Schemas['ApnsEnvironment']): ApnsEnvironment => {
  switch (environment) {
    case 'sandbox':
      return ApnsEnvironment.Sandbox;
    case 'production':
      return ApnsEnvironment.Production;
  }
};

const toDevice = (row: DeviceRow): Device => ({
  id: row.id,
  platform: row.platform,
  apnsEnvironment: row.apnsEnvironment,
  createdAt: row.createdAt.toISOString(),
});

/** The devices that receive silent sync pushes. */
export class DeviceService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly auth: Authenticator,
  ) {}

  async registerDevice(request: RegisterRequest, reply: FastifyReply) {
    const { userId, grantId } = this.auth.principalOf(request);
    const platform = toPlatform(request.body.platform);
    const apnsEnvironment = toEnvironment(request.body.apnsEnvironment);
    const { apnsToken } = request.body;
    // APNs gives a device one token per app install, so the token identifies the device. Taking
    // over the row moves it to the grant that registered it most recently: after signing in
    // again, the old grant's revocation mustn't stop this device's pushes.
    const row = await this.db
      .insertInto('pushDevices')
      .values({ userId, grantId, platform, apnsToken, apnsEnvironment })
      .onConflict((conflict) =>
        conflict.column('apnsToken').doUpdateSet((eb) => ({
          userId: eb.ref('excluded.userId'),
          grantId: eb.ref('excluded.grantId'),
          platform: eb.ref('excluded.platform'),
          apnsEnvironment: eb.ref('excluded.apnsEnvironment'),
          lastSeenAt: new Date(),
        })),
      )
      .returningAll()
      .executeTakeFirstOrThrow();
    return reply.code(201).send(toDevice(row));
  }

  async unregisterDevice(request: FastifyRequest<{ Params: IdParams }>, reply: FastifyReply) {
    const { userId } = this.auth.principalOf(request);
    const deleted = await this.db
      .deleteFrom('pushDevices')
      .where('userId', '=', userId)
      .where('id', '=', request.params.id)
      .executeTakeFirst();
    if (deleted.numDeletedRows === 0n) {
      throw notFound('device');
    }
    return reply.code(204).send();
  }
}
