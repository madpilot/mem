import { beforeEach, describe, expect, it } from 'vitest';
import { TlsMode } from './config.js';
import type { DatabaseConfig } from './config.js';
import { connectionConfig } from './connect.js';

describe('connectionConfig', () => {
  let config: DatabaseConfig;
  const subject = () => connectionConfig(config);

  beforeEach(() => {
    config = {
      host: 'db.internal',
      port: 5432,
      database: 'mem',
      user: 'mem_app',
      password: 'hunter2',
      tls: { mode: TlsMode.VerifyFull, ca: 'ca' },
    };
  });

  describe('with verify-full', () => {
    it('checks the server certificate against the CA', () => {
      expect(subject().ssl).toEqual({ ca: 'ca', rejectUnauthorized: true });
    });
  });

  describe('with a client certificate', () => {
    beforeEach(() => {
      config.tls = {
        mode: TlsMode.VerifyFull,
        ca: 'ca',
        clientCertificate: { cert: 'cert', key: 'key' },
      };
    });

    it('presents the certificate and key', () => {
      expect(subject().ssl).toEqual({
        ca: 'ca',
        cert: 'cert',
        key: 'key',
        rejectUnauthorized: true,
      });
    });
  });

  describe('with TLS but no verification', () => {
    beforeEach(() => {
      config.tls = { mode: TlsMode.Require };
    });

    it('accepts any server certificate', () => {
      expect(subject().ssl).toEqual({ rejectUnauthorized: false });
    });
  });

  describe('with TLS disabled', () => {
    beforeEach(() => {
      config.tls = { mode: TlsMode.Disable };
    });

    it('connects in plain text', () => {
      expect(subject().ssl).toBe(false);
    });
  });
});
