import { useEffect, useState } from 'react';

/** Tells every hook reading a stored set that it changed, as `storage` only does across tabs. */
const CHANGED_EVENT = 'mem:stored-set';

const read = (key: string): Array<string> => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
};

/** Adds the ID to the stored set, or takes it out, from anywhere, such as a keyboard shortcut. */
export const toggleStored = (key: string, id: string): void => {
  const next = new Set(read(key));
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  localStorage.setItem(key, JSON.stringify([...next]));
  window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: key }));
};

/**
 * A set of IDs kept in this browser, such as which categories are collapsed. It's a view choice
 * for this browser only, as the apps keep theirs on each device, so it isn't synced.
 */
export const useStoredSet = (key: string): [ReadonlySet<string>, (id: string) => void] => {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set(read(key)));

  useEffect(() => {
    const reread = (event: Event) => {
      if (event instanceof CustomEvent && event.detail === key) {
        setIds(new Set(read(key)));
      }
    };
    window.addEventListener(CHANGED_EVENT, reread);
    return () => {
      window.removeEventListener(CHANGED_EVENT, reread);
    };
  }, [key]);

  const toggle = (id: string) => {
    toggleStored(key, id);
  };
  return [ids, toggle];
};
