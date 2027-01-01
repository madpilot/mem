import type { ReactNode } from 'react';
import type { Task } from '../api.js';
import { taskCount } from '../lists.js';
import { useEdits } from '../edits.js';
import { Dialog } from './Dialog.js';
import dialogStyles from './Dialog.module.css';
import styles from './BulkActions.module.css';
import { CalendarIcon, CloseIcon, FlagIcon, MoveIcon, TrashIcon } from './Icons.js';
import { SchedulePicker } from './SchedulePicker.js';
import { CategoryChooser } from './TaskActions.js';

/** Which sheet a bulk change or a shortcut has open. */
export enum Choosing {
  DoDate = 'doDate',
  Deadline = 'deadline',
  Category = 'category',
  Priority = 'priority',
  Delete = 'delete',
  Shortcuts = 'shortcuts',
}

export type BulkBarProps = {
  count: number;
  choose: (choosing: Choosing) => void;
  done: () => void;
};

/** What the Mac's toolbar offers while several tasks are picked. */
export const BulkBar = ({ count, choose, done }: BulkBarProps) => {
  const action = (choosing: Choosing, label: string, icon: ReactNode) => (
    <button
      type="button"
      className={styles.action}
      onClick={() => {
        choose(choosing);
      }}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <div className={styles.bar} role="toolbar" aria-label="Selected tasks">
      <span className={styles.count}>{`${String(count)} selected`}</span>
      {action(Choosing.DoDate, 'Do Date', <CalendarIcon className={styles.icon} />)}
      {action(Choosing.Category, 'Move To…', <MoveIcon className={styles.icon} />)}
      {action(Choosing.Deadline, 'Deadline', <FlagIcon className={styles.icon} />)}
      {action(Choosing.Priority, 'Priority', <FlagIcon className={styles.icon} />)}
      {action(Choosing.Delete, 'Delete', <TrashIcon className={styles.icon} />)}
      <button type="button" className={styles.done} aria-label="Done" onClick={done}>
        <CloseIcon className={styles.icon} />
      </button>
    </div>
  );
};

export type ChoosersProps = {
  choosing: Choosing | undefined;
  /** The tasks the change applies to: those picked, or the open one. */
  targets: Array<Task>;
  close: () => void;
  /** Called once a change has been made to the tasks. */
  changed: () => void;
};

const SHORTCUTS: Array<[string, string]> = [
  ['J / K, ↓ / ↑', 'Next or previous task'],
  ['⌘↑ / ⌘↓', 'First or last task'],
  ['⇧J / ⇧K, ⇧↓ / ⇧↑', 'Grow the selection'],
  ['X', 'Start or change a selection'],
  ['Return', 'Open the task'],
  ['Esc', 'Drop the selection, or close the task'],
  ['E', 'Complete'],
  ['⇧E', 'Show or hide sub-tasks'],
  ['T', 'Do date'],
  ['⇧T', 'Clear the do date'],
  ['1–4', 'Priority'],
  ['Y', 'Choose a priority'],
  ['V', 'Move to…'],
  ['Delete', 'Delete'],
  ['A', 'Add to this list'],
  ['Q', 'Quick add'],
  ['F, / or ⌘F', 'Search'],
  ['M', 'Show or hide the sidebar'],
  ['G then I, T or U', 'Go to Inbox, Today or Upcoming'],
  ['⇧← / ⇧→', 'Week back or on, in Upcoming'],
  ['⌘Z', 'Undo'],
  ['?', 'These shortcuts'],
];

/** The sheets a bulk change or shortcut opens, applied to every target. */
export const Choosers = ({ choosing, targets, close, changed }: ChoosersProps) => {
  const { edit, remove } = useEdits();
  const only = targets.length === 1 ? targets[0] : undefined;
  const apply = (change: () => void) => {
    change();
    changed();
  };

  switch (choosing) {
    case undefined:
      return null;
    case Choosing.DoDate:
    case Choosing.Deadline:
      return (
        <SchedulePicker
          title={choosing === Choosing.DoDate ? 'Do Date' : 'Deadline'}
          value={(choosing === Choosing.DoDate ? only?.doDate : only?.deadline) ?? null}
          onPick={(date) => {
            apply(() => {
              edit(targets, choosing === Choosing.DoDate ? { doDate: date } : { deadline: date });
            });
          }}
          close={close}
        />
      );
    case Choosing.Category:
      return (
        <CategoryChooser
          selectedId={only?.categoryId}
          onPick={(categoryId) => {
            // A sub-task moves with its parent.
            apply(() => {
              edit(
                targets.filter((task) => task.parentTaskId === null),
                { categoryId },
              );
            });
          }}
          close={close}
        />
      );
    case Choosing.Priority:
      return (
        <Dialog title="Priority" close={close}>
          <div className={dialogStyles.choices}>
            {[1, 2, 3, 4].map((priority) => (
              <button
                key={priority}
                type="button"
                className={dialogStyles.choice}
                onClick={() => {
                  close();
                  apply(() => {
                    edit(targets, { priority });
                  });
                }}
              >
                {`Priority ${String(priority)}`}
              </button>
            ))}
          </div>
        </Dialog>
      );
    case Choosing.Delete:
      return (
        <Dialog
          title={targets.length === 1 ? 'Delete 1 task?' : `Delete ${taskCount(targets.length)}?`}
          close={close}
        >
          <div className={dialogStyles.choices}>
            <button
              type="button"
              className={[dialogStyles.choice, dialogStyles.destructive].join(' ')}
              onClick={() => {
                close();
                apply(() => {
                  remove(targets);
                });
              }}
            >
              Delete
            </button>
            <button type="button" className={dialogStyles.choice} onClick={close}>
              Cancel
            </button>
          </div>
        </Dialog>
      );
    case Choosing.Shortcuts:
      return (
        <Dialog title="Keyboard Shortcuts" close={close}>
          <dl className={styles.shortcuts}>
            {SHORTCUTS.map(([keys, does]) => (
              <div key={keys} className={styles.shortcut}>
                <dt className={styles.keys}>{keys}</dt>
                <dd className={styles.does}>{does}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      );
  }
};
