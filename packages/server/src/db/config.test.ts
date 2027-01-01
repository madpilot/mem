import { beforeEach, describe, expect, it } from 'vitest';
import { DatabaseConfigError, loadDatabaseConfig, TlsMode } from './config.js';
import type { Environment } from './config.js';

const SECRETS: Record<string, string> = {
  '/run/secrets/db_password': 'hunter2',
  '/run/secrets/db_ca': '-----BEGIN CERTIFICATE-----',
  '/run/secrets/db_client_cert': 'client certificate',
  '/run/secrets/db_client_key': 'client key',
};

const readSecret = (path: string): string => {
  const secret = SECRETS[path];
  if (secret === undefined) {
    throw new Error(`No such secret: ${path}`);
  }
  return secret;
};

describe('loadDatabaseConfig', () => {
  let env: Environment;
  const subject = () => loadDatabaseConfig(env, readSecret);

  beforeEach(() => {
    env = {
      DATABASE_HOST: 'db.internal',
      DATABASE_USER: 'mem_app',
      DATABASE_PASSWORD_FILE: '/run/secrets/db_password',
      DATABASE_CA_FILE: '/run/secrets/db_ca',
    };
  });

  describe('with only the required settings', () => {
    it('requires TLS with the pinned CA', () => {
      expect(subject().tls).toEqual({
        mode: TlsMode.VerifyFull,
        ca: '-----BEGIN CERTIFICATE-----',
      });
    });

    it('reads the password from its file', () => {
      expect(subject().password).toBe('hunter2');
    });

    it('defaults the port and database name', () => {
      expect(subject()).toMatchObject({ port: 5432, database: 'mem' });
    });
  });

  describe('when a required setting is missing', () => {
    beforeEach(() => {
      delete env.DATABASE_HOST;
    });

    it('names the missing setting', () => {
      expect(subject).toThrow(new DatabaseConfigError('DATABASE_HOST must be set'));
    });
  });

  describe('when TLS is on and the CA file is missing', () => {
    beforeEach(() => {
      delete env.DATABASE_CA_FILE;
    });

    it('refuses to connect without a CA to check against', () => {
      expect(subject).toThrow(new DatabaseConfigError('DATABASE_CA_FILE must be set'));
    });
  });

  describe('with a client certificate', () => {
    beforeEach(() => {
      env.DATABASE_CLIENT_CERT_FILE = '/run/secrets/db_client_cert';
      env.DATABASE_CLIENT_KEY_FILE = '/run/secrets/db_client_key';
    });

    it('presents the certificate and key', () => {
      expect(subject().tls).toEqual({
        mode: TlsMode.VerifyFull,
        ca: '-----BEGIN CERTIFICATE-----',
        clientCertificate: { cert: 'client certificate', key: 'client key' },
      });
    });

    it('still sends the password when one is set', () => {
      expect(subject().password).toBe('hunter2');
    });

    describe('and no password', () => {
      beforeEach(() => {
        delete env.DATABASE_PASSWORD_FILE;
      });

      it('connects with the certificate alone', () => {
        expect(subject().password).toBeUndefined();
      });
    });

    describe('and no key', () => {
      beforeEach(() => {
        delete env.DATABASE_CLIENT_KEY_FILE;
      });

      it('refuses half a certificate', () => {
        expect(subject).toThrow(
          new DatabaseConfigError(
            'Set both DATABASE_CLIENT_CERT_FILE and DATABASE_CLIENT_KEY_FILE, or neither',
          ),
        );
      });
    });

    describe('and TLS is disabled', () => {
      beforeEach(() => {
        env.DATABASE_HOST = '127.0.0.1';
        env.DATABASE_TLS = 'disable';
      });

      it('refuses a certificate it would never send', () => {
        expect(subject).toThrow(
          new DatabaseConfigError('A client certificate needs DATABASE_TLS=verify-full'),
        );
      });
    });
  });

  describe('without a client certificate or a password', () => {
    beforeEach(() => {
      delete env.DATABASE_PASSWORD_FILE;
    });

    it('requires the password', () => {
      expect(subject).toThrow(new DatabaseConfigError('DATABASE_PASSWORD_FILE must be set'));
    });
  });

  describe('when TLS is disabled', () => {
    beforeEach(() => {
      env.DATABASE_TLS = 'disable';
    });

    it('refuses a remote host', () => {
      expect(subject).toThrow(DatabaseConfigError);
    });

    describe('and the host is loopback', () => {
      beforeEach(() => {
        env.DATABASE_HOST = '127.0.0.1';
      });

      it('connects without TLS', () => {
        expect(subject().tls).toEqual({ mode: TlsMode.Disable });
      });
    });
  });

  describe('when the TLS mode is unknown', () => {
    beforeEach(() => {
      env.DATABASE_TLS = 'prefer';
    });

    it('refuses it rather than falling back', () => {
      expect(subject).toThrow(DatabaseConfigError);
    });
  });

  describe('when the port is not a number', () => {
    beforeEach(() => {
      env.DATABASE_PORT = 'postgres';
    });

    it('refuses it', () => {
      expect(subject).toThrow(DatabaseConfigError);
    });
  });
});
