import { useEffect, useRef } from 'react';
import { ListShortcuts } from '../shortcuts.js';
import type { Command } from '../shortcuts.js';

/** Upcoming's week strip listens for this to move a week, with the weeks to move as `detail`. */
export const WEEK_EVENT = 'mem:week';

// Keys typed into a field are text, and a button or link takes its own Return.
const ownsKey = (target: EventTarget | null, key: string): boolean => {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
    return true;
  }
  return (key === 'Enter' || key === ' ') && ['BUTTON', 'A'].includes(target.tagName);
};

// A sheet or menu that's open has the keyboard, and handles Escape itself.
const somethingOpen = (): boolean =>
  document.querySelector('[role="dialog"], [role="menu"]') !== null;

/** Hands the list's keyboard shortcuts to `perform`, while nothing else wants the keys. */
export const useListKeys = (perform: (command: Command) => void): void => {
  const performRef = useRef(perform);
  performRef.current = perform;

  useEffect(() => {
    const shortcuts = new ListShortcuts();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || ownsKey(event.target, event.key) || somethingOpen()) {
        return;
      }
      const command = shortcuts.command(event, Date.now());
      if (command !== undefined) {
        event.preventDefault();
        performRef.current(command);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);
};
