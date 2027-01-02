import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadServerConfig, ServerConfigError } from './config.js';
import type { Environment } from './db/config.js';

const APNS_KEY = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ format: 'pem', type: 'pkcs8' })
  .toString();

const TOTP_KEY = randomBytes(32).toString('base64');

const PRIVATE_JWKS = JSON.stringify({ keys: [{ kty: 'RSA', n: 'n', e: 'AQAB', d: 'd' }] });

describe('loadServerConfig', () => {
  let env: Environment;
  let secrets: Record<string, string>;

  const readSecret = (path: string): string => {
    const secret = secrets[path];
    if (secret === undefined) {
      throw new Error(`No such secret: ${path}`);
    }
    return secret;
  };
  const subject = () => loadServerConfig(env, readSecret);

  beforeEach(() => {
    env = {
      MEM_PUBLIC_URL: 'https://mem.example.com',
      MEM_COOKIE_KEYS_FILE: '/run/secrets/cookie_keys',
      MEM_JWKS_FILE: '/run/secrets/jwks',
      MEM_TOTP_KEY_FILE: '/run/secrets/totp_key',
      DATABASE_HOST: 'db.internal',
      DATABASE_USER: 'mem_app',
      DATABASE_PASSWORD_FILE: '/run/secrets/db_password',
      DATABASE_TLS: 'verify-full',
      DATABASE_CA_FILE: '/run/secrets/db_ca',
    };
    secrets = {
      '/run/secrets/cookie_keys': `${'a'.repeat(64)}\n${'b'.repeat(64)}\n`,
      '/run/secrets/jwks': PRIVATE_JWKS,
      '/run/secrets/totp_key': TOTP_KEY,
      '/run/secrets/db_password': 'hunter2',
      '/run/secrets/db_ca': 'ca',
    };
  });

  describe('with every setting', () => {
    it('uses the public URL as the issuer origin', () => {
      expect(subject().publicUrl.origin).toBe('https://mem.example.com');
    });

    it('reads every cookie key, newest first', () => {
      expect(subject().cookieKeys).toEqual(['a'.repeat(64), 'b'.repeat(64)]);
    });

    it("doesn't trust proxy headers unless told to", () => {
      expect(subject().trustProxy).toBe(0);
    });
  });

  describe('with secrets in the environment', () => {
    beforeEach(() => {
      delete env.MEM_COOKIE_KEYS_FILE;
      delete env.MEM_JWKS_FILE;
      delete env.MEM_TOTP_KEY_FILE;
      env.MEM_COOKIE_KEYS = `${'c'.repeat(64)},${'d'.repeat(64)}`;
      env.MEM_JWKS = PRIVATE_JWKS;
      env.MEM_TOTP_KEY = TOTP_KEY;
    });

    it('reads comma-separated cookie keys, newest first', () => {
      expect(subject().cookieKeys).toEqual(['c'.repeat(64), 'd'.repeat(64)]);
    });

    it('reads the key set', () => {
      expect(subject().jwks.keys).toHaveLength(1);
    });

    it('reads the TOTP key', () => {
      expect(subject().totpKey).toEqual(Buffer.from(TOTP_KEY, 'base64'));
    });

    describe('and in files too', () => {
      beforeEach(() => {
        env.MEM_COOKIE_KEYS_FILE = '/run/secrets/cookie_keys';
      });

      it('prefers the environment', () => {
        expect(subject().cookieKeys).toEqual(['c'.repeat(64), 'd'.repeat(64)]);
      });
    });
  });

  describe('without a secret in either place', () => {
    beforeEach(() => {
      delete env.MEM_JWKS_FILE;
    });

    it('names both settings', () => {
      expect(subject).toThrow(new ServerConfigError('MEM_JWKS or MEM_JWKS_FILE must be set'));
    });
  });

  describe('behind one proxy', () => {
    beforeEach(() => {
      env.MEM_TRUST_PROXY = '1';
    });

    it('trusts one hop', () => {
      expect(subject().trustProxy).toBe(1);
    });
  });

  describe('when told to trust every proxy', () => {
    beforeEach(() => {
      env.MEM_TRUST_PROXY = 'true';
    });

    it('refuses it, because the client could then choose its own address', () => {
      expect(subject).toThrow(ServerConfigError);
    });
  });

  describe('when the public URL is plain http on a remote host', () => {
    beforeEach(() => {
      env.MEM_PUBLIC_URL = 'http://mem.example.com';
    });

    it('refuses it', () => {
      expect(subject).toThrow(ServerConfigError);
    });
  });

  describe('when the public URL is plain http on localhost', () => {
    beforeEach(() => {
      env.MEM_PUBLIC_URL = 'http://localhost:3000';
    });

    it('allows it for local development', () => {
      expect(subject().publicUrl.port).toBe('3000');
    });
  });

  describe('when the public URL has a path', () => {
    beforeEach(() => {
      env.MEM_PUBLIC_URL = 'https://mem.example.com/app';
    });

    it('refuses it, because the issuer must be an origin', () => {
      expect(subject).toThrow(ServerConfigError);
    });
  });

  describe('when a cookie key is short', () => {
    beforeEach(() => {
      secrets['/run/secrets/cookie_keys'] = 'short';
    });

    it('refuses it', () => {
      expect(subject).toThrow(ServerConfigError);
    });
  });

  describe('when the key set holds only public keys', () => {
    beforeEach(() => {
      secrets['/run/secrets/jwks'] = JSON.stringify({ keys: [{ kty: 'RSA', n: 'n', e: 'AQAB' }] });
    });

    it('refuses it, because it could not sign anything', () => {
      expect(subject).toThrow(ServerConfigError);
    });
  });

  describe('when the TOTP key is the wrong length', () => {
    beforeEach(() => {
      secrets['/run/secrets/totp_key'] = randomBytes(16).toString('base64');
    });

    it('refuses it', () => {
      expect(subject).toThrow(ServerConfigError);
    });
  });

  describe('without APNs settings', () => {
    it('sends no pushes', () => {
      expect(subject().apns).toBeUndefined();
    });
  });

  describe('with every APNs setting', () => {
    beforeEach(() => {
      env.MEM_APNS_KEY_FILE = '/run/secrets/apns_key';
      env.MEM_APNS_KEY_ID = 'KEY1234567';
      env.MEM_APNS_TEAM_ID = 'TEAM123456';
      secrets['/run/secrets/apns_key'] = APNS_KEY;
    });

    it('reads the key, and defaults the topic to the iOS bundle ID', () => {
      expect(subject().apns).toMatchObject({
        keyId: 'KEY1234567',
        teamId: 'TEAM123456',
        topic: 'au.id.eftos.myles.mem',
      });
    });

    describe('with the key in the environment instead', () => {
      beforeEach(() => {
        delete env.MEM_APNS_KEY_FILE;
        env.MEM_APNS_KEY = APNS_KEY;
      });

      it('reads it', () => {
        expect(subject().apns?.key.asymmetricKeyType).toBe('ec');
      });
    });

    describe('but a key that is not a .p8', () => {
      beforeEach(() => {
        secrets['/run/secrets/apns_key'] = 'not a key';
      });

      it('refuses to start', () => {
        expect(subject).toThrow(ServerConfigError);
      });
    });
  });

  describe('with only some APNs settings', () => {
    beforeEach(() => {
      env.MEM_APNS_KEY_ID = 'KEY1234567';
    });

    it('refuses to start rather than never pushing', () => {
      expect(subject).toThrow(/must be set together/);
    });
  });
});
