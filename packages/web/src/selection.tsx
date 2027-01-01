import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { Click, NO_SELECTION, clickTask, singleOf } from './list-selection.js';
import type { ListSelection } from './list-selection.js';

/** The tasks picked in the list: one, open in the inspector, or several for a bulk change. */
export type Selection = {
  selection: ListSelection;
  /** Picks exactly these, opening the task when it's one and closing the inspector when not. */
  pick: (next: ListSelection) => void;
  click: (id: string, click: Click) => void;
  clear: () => void;
};

const SelectionContext = createContext<Selection | undefined>(undefined);

export const useSelection = (): Selection => {
  const selection = useContext(SelectionContext);
  if (selection === undefined) {
    throw new Error('useSelection needs a SelectionProvider above it.');
  }
  return selection;
};

/** The list's tasks as shown, top to bottom, which is what the arrow keys and Shift-click follow. */
export const visibleOrder = (): Array<string> =>
  [...document.querySelectorAll<HTMLElement>('main [data-task-id]')].flatMap((row) =>
    row.dataset.taskId === undefined ? [] : [row.dataset.taskId],
  );

type SelectionProviderProps = {
  children: ReactNode;
};

/**
 * Keeps the picked tasks, with the open one in the URL's `?task=`, so a link, Back and a reload
 * all agree with the list about which task is open.
 */
export const SelectionProvider = ({ children }: SelectionProviderProps) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { pathname } = useLocation();
  const openTaskId = searchParams.get('task');
  const [selection, setSelection] = useState<ListSelection>(NO_SELECTION);
  // Clicks can land before the last one has rendered, so each builds on the latest selection.
  const latest = useRef(selection);
  latest.current = selection;

  // Another list starts with nothing picked, as in the apps.
  useEffect(() => {
    setSelection(NO_SELECTION);
  }, [pathname]);

  // The URL changed on its own, from Back, a link or closing the inspector.
  useEffect(() => {
    setSelection((current) => {
      if (openTaskId === null) {
        return current.ids.size === 1 ? NO_SELECTION : current;
      }
      return singleOf(current) === openTaskId
        ? current
        : clickTask(NO_SELECTION, openTaskId, Click.Plain, []);
    });
  }, [openTaskId]);

  const pick = (next: ListSelection) => {
    latest.current = next;
    setSelection(next);
    const single = singleOf(next);
    setSearchParams((current) => {
      if ((current.get('task') ?? undefined) === single) {
        return current;
      }
      const params = new URLSearchParams(current);
      if (single === undefined) {
        params.delete('task');
      } else {
        params.set('task', single);
      }
      return params;
    });
  };

  const value: Selection = {
    selection,
    pick,
    click: (id, click) => {
      pick(clickTask(latest.current, id, click, visibleOrder()));
    },
    clear: () => {
      pick(NO_SELECTION);
    },
  };
  return <SelectionContext value={value}>{children}</SelectionContext>;
};
