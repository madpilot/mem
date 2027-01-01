import { describe, expect, it } from 'vitest';
import type { AuditEvent, FocusProfile } from './api.js';
import { describeAuditEvent, hiddenByParent, hiddenSummary, nameTaken } from './settings.js';
import { buildCategory } from './test/fixtures.js';

const profile = (overrides: Partial<FocusProfile> = {}): FocusProfile => ({
  id: 'p1',
  name: 'Driving',
  hiddenCategoryIds: [],
  notifyOnActivate: false,
  createdAt: '2027-01-01T00:00:00Z',
  updatedAt: '2027-01-01T00:00:00Z',
  ...overrides,
});

const event = (overrides: Partial<AuditEvent>): AuditEvent => ({
  id: 'e1',
  type: 'login.succeeded',
  clientId: null,
  ip: null,
  userAgent: null,
  details: {},
  createdAt: '2027-01-01T00:00:00Z',
  ...overrides,
});

describe('hiddenByParent', () => {
  it('finds every category inside a hidden one, however deep', () => {
    const work = buildCategory({ name: 'Work' });
    const clients = buildCategory({ parentId: work.id });
    const acme = buildCategory({ parentId: clients.id });
    const home = buildCategory();

    expect(hiddenByParent([work, clients, acme, home], new Set([work.id]))).toEqual(
      new Set([clients.id, acme.id]),
    );
  });
});

describe('hiddenSummary', () => {
  const names = new Map([
    ['w', 'Work'],
    ['h', 'Home'],
  ]);

  it('lists the hidden categories', () => {
    expect(hiddenSummary(profile({ hiddenCategoryIds: ['w', 'h'] }), names, 'en-AU')).toBe(
      'Hides Work and Home',
    );
  });

  it('says so when it hides nothing that still exists', () => {
    expect(hiddenSummary(profile({ hiddenCategoryIds: ['gone'] }), names, 'en-AU')).toBe(
      'Hides nothing',
    );
  });
});

describe('nameTaken', () => {
  const profiles = [profile({ id: 'p1', name: 'Driving' })];

  it('matches another profile’s name, ignoring case and spaces', () => {
    expect(nameTaken(profiles, ' driving ', undefined)).toBe(true);
  });

  it('ignores the profile being edited', () => {
    expect(nameTaken(profiles, 'Driving', 'p1')).toBe(false);
  });
});

describe('describeAuditEvent', () => {
  it('names how a sign-in was made', () => {
    expect(describeAuditEvent(event({ details: { method: 'passkey' } }))).toBe(
      'Signed in with passkey',
    );
  });

  it('names the passkey added', () => {
    expect(
      describeAuditEvent(event({ type: 'passkey.registered', details: { name: 'MacBook' } })),
    ).toBe('Passkey added: “MacBook”');
  });

  it('shows an event type it doesn’t know as itself', () => {
    expect(describeAuditEvent(event({ type: 'something.new' }))).toBe('something.new');
  });
});
