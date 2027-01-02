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
      DATABASE_TLS: 'verify-full',
      DATABASE_CA_FILE: '/run/secrets/db_ca',
    };
  });

  describe('without a TLS mode', () => {
    beforeEach(() => {
      delete env.DATABASE_TLS;
      delete env.DATABASE_CA_FILE;
    });

    it('connects without TLS', () => {
      expect(subject().tls).toEqual({ mode: TlsMode.Disable });
    });

    describe('but with a CA file', () => {
      beforeEach(() => {
        env.DATABASE_CA_FILE = '/run/secrets/db_ca';
      });

      it('refuses to drop to plain text, since verify-full was once the default', () => {
        expect(subject).toThrow(
          new DatabaseConfigError(
            "DATABASE_CA_FILE is set but DATABASE_TLS isn't, and TLS is off by default: set DATABASE_TLS=verify-full",
          ),
        );
      });
    });

    describe('but with a client certificate', () => {
      beforeEach(() => {
        env.DATABASE_CLIENT_CERT_FILE = '/run/secrets/db_client_cert';
        env.DATABASE_CLIENT_KEY_FILE = '/run/secrets/db_client_key';
      });

      it('refuses to drop to plain text', () => {
        expect(subject).toThrow(/DATABASE_CLIENT_CERT_FILE is set but DATABASE_TLS isn't/);
      });
    });
  });

  describe('with verify-full', () => {
    it('requires TLS with the pinned CA', () => {
      expect(subject().tls).toEqual({
        mode: TlsMode.VerifyFull,
        ca: '-----BEGIN CERTIFICATE-----',
      });
    });

    it('reads the password from its file', () => {
      expect(subject().password).toBe('hunter2');
    });
  });

  describe('with the password in the environment', () => {
    beforeEach(() => {
      delete env.DATABASE_PASSWORD_FILE;
      env.DATABASE_PASSWORD = 'correct horse';
    });

    it('uses it', () => {
      expect(subject().password).toBe('correct horse');
    });

    describe('and a password file', () => {
      beforeEach(() => {
        env.DATABASE_PASSWORD_FILE = '/run/secrets/db_password';
      });

      it('prefers the environment', () => {
        expect(subject().password).toBe('correct horse');
      });
    });

    describe('and it is empty', () => {
      beforeEach(() => {
        env.DATABASE_PASSWORD = '';
        env.DATABASE_PASSWORD_FILE = '/run/secrets/db_password';
      });

      it('falls back to the file', () => {
        expect(subject().password).toBe('hunter2');
      });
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
          new DatabaseConfigError(
            'A client certificate needs TLS: DATABASE_TLS must not be disable',
          ),
        );
      });
    });

    describe('and TLS without verification', () => {
      beforeEach(() => {
        env.DATABASE_TLS = 'require';
      });

      it('still presents the certificate', () => {
        expect(subject().tls).toEqual({
          mode: TlsMode.Require,
          clientCertificate: { cert: 'client certificate', key: 'client key' },
        });
      });
    });
  });

  describe('without a client certificate or a password', () => {
    beforeEach(() => {
      delete env.DATABASE_PASSWORD_FILE;
    });

    it('requires the password', () => {
      expect(subject).toThrow(
        new DatabaseConfigError('DATABASE_PASSWORD or DATABASE_PASSWORD_FILE must be set'),
      );
    });
  });

  describe('when TLS is disabled', () => {
    beforeEach(() => {
      env.DATABASE_TLS = 'disable';
    });

    it('connects to a remote host without TLS', () => {
      expect(subject().tls).toEqual({ mode: TlsMode.Disable });
    });
  });

  describe('when TLS is required without verification', () => {
    beforeEach(() => {
      env.DATABASE_TLS = 'require';
      delete env.DATABASE_CA_FILE;
    });

    it('connects over TLS without a CA', () => {
      expect(subject().tls).toEqual({ mode: TlsMode.Require });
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
