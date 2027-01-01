import { useState } from 'react';

const read = (key: string): Array<string> => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
};

/**
 * A set of IDs kept in this browser, such as which categories are collapsed. It's a view choice
 * for this browser only, as the apps keep theirs on each device, so it isn't synced.
 */
export const useStoredSet = (key: string): [ReadonlySet<string>, (id: string) => void] => {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set(read(key)));
  const toggle = (id: string) => {
    const next = new Set(ids);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setIds(next);
    localStorage.setItem(key, JSON.stringify([...next]));
  };
  return [ids, toggle];
};
