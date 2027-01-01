import type { AuditEvent, Category, FocusProfile } from './api.js';

/**
 * Categories a profile hides because a category they sit inside is hidden. The editor shows them
 * ticked and fixed, since unticking one wouldn't show it.
 */
export const hiddenByParent = (
  categories: Array<Category>,
  hidden: ReadonlySet<string>,
): Set<string> => {
  const parentOf = new Map(categories.map((category) => [category.id, category.parentId]));
  const inherited = new Set<string>();
  for (const category of categories) {
    let parentId = category.parentId;
    while (parentId !== null) {
      if (hidden.has(parentId)) {
        inherited.add(category.id);
        break;
      }
      parentId = parentOf.get(parentId) ?? null;
    }
  }
  return inherited;
};

/** "Hides Work and Home", as the apps say it, naming only categories that still exist. */
export const hiddenSummary = (
  profile: FocusProfile,
  names: ReadonlyMap<string, string>,
  locale: string | undefined,
): string => {
  const hidden = profile.hiddenCategoryIds.flatMap((id) => {
    const name = names.get(id);
    return name === undefined ? [] : [name];
  });
  if (hidden.length === 0) {
    return 'Hides nothing';
  }
  return `Hides ${new Intl.ListFormat(locale, { type: 'conjunction' }).format(hidden)}`;
};

/** Whether another profile has this name, ignoring case, as the server does. */
/** Something named uniquely, ignoring case, as focus profiles and categories are. */
export type Named = {
  id: string;
  name: string;
};

export const nameTaken = (
  named: Array<Named>,
  name: string,
  exceptId: string | undefined,
): boolean => {
  const wanted = name.trim().toLocaleLowerCase();
  return named.some((item) => item.id !== exceptId && item.name.toLocaleLowerCase() === wanted);
};

const EVENT_NAMES: Record<string, string> = {
  'owner.bootstrapped': 'Account created',
  'login.succeeded': 'Signed in',
  'login.failed': 'Sign-in failed',
  'recovery_code.used': 'Recovery code used',
  'grant.created': 'App connected',
  'grant.revoked': 'App disconnected',
  'passkey.registered': 'Passkey added',
  'passkey.registration_failed': 'Passkey not added',
  'passkey.removed': 'Passkey removed',
};

/** A line for the audit log. An event type this version doesn't know shows as itself. */
export const describeAuditEvent = (event: AuditEvent): string => {
  const name = EVENT_NAMES[event.type] ?? event.type;
  const { method, name: passkeyName } = event.details;
  if (typeof method === 'string') {
    return `${name} with ${method}`;
  }
  return typeof passkeyName === 'string' ? `${name}: “${passkeyName}”` : name;
};
