import { useEffect, useState } from 'react';
import { useMatch } from 'react-router';
import { useTodayDate } from '../queries.js';
import type { AddPreset } from '../quick-add.js';
import styles from './AddTask.module.css';
import { PlusIcon } from './Icons.js';
import { QuickAdd } from './QuickAdd.js';

/** What a task added from the open list gets, as the apps preset it from the selection. */
const useRoutePreset = (): AddPreset => {
  const today = useTodayDate();
  const onToday = useMatch('/today') !== null;
  const categoryId = useMatch('/categories/:id')?.params.id;
  if (onToday) {
    return { doDate: { kind: 'floatingDate', date: today } };
  }
  return categoryId === undefined ? {} : { categoryId };
};

export type AddTaskRowProps = {
  preset: AddPreset;
};

/** The "Add task" line at the foot of a list, which opens quick add in its place. */
export const AddTaskRow = ({ preset }: AddTaskRowProps) => {
  const [open, setOpen] = useState(false);
  if (open) {
    return (
      <div className={styles.inline}>
        <QuickAdd
          preset={preset}
          close={() => {
            setOpen(false);
          }}
        />
      </div>
    );
  }
  return (
    <button
      type="button"
      className={styles.row}
      // The A shortcut opens the list's first add row.
      data-add-row
      onClick={() => {
        setOpen(true);
      }}
    >
      <PlusIcon className={styles.icon} />
      Add task
    </button>
  );
};

export type AddTaskDialogProps = {
  close: () => void;
};

/** Quick add over the window, from the sidebar. Stays open to add the next task. */
export const AddTaskDialog = ({ close }: AddTaskDialogProps) => {
  const preset = useRoutePreset();

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [close]);

  return (
    <div
      className={styles.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          close();
        }
      }}
    >
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label="Add task">
        <QuickAdd preset={preset} close={close} />
      </div>
    </div>
  );
};
