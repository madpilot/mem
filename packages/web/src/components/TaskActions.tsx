import { useState } from 'react';
import type { Task } from '../api.js';
import { useEdits } from '../edits.js';
import { outline } from '../lists.js';
import { useCategories } from '../queries.js';
import { Dialog } from './Dialog.js';
import dialogStyles from './Dialog.module.css';
import {
  CalendarIcon,
  CheckIcon,
  DuplicateIcon,
  EllipsisIcon,
  FlagIcon,
  HashIcon,
  InboxIcon,
  MoveIcon,
  TrashIcon,
} from './Icons.js';
import { Menu } from './Menu.js';
import { SchedulePicker } from './SchedulePicker.js';
import styles from './TaskRow.module.css';

/** Which of the menu's sheets is open. */
enum Choosing {
  DoDate = 'doDate',
  Deadline = 'deadline',
  Category = 'category',
}

const INDENT_CLASS: Record<number, string | undefined> = {
  1: dialogStyles.indent1,
  2: dialogStyles.indent2,
  3: dialogStyles.indent3,
};

const FLAG_CLASS: Record<number, string | undefined> = {
  1: styles.flag1,
  2: styles.flag2,
  3: styles.flag3,
};

export type CategoryChooserProps = {
  /** Ticked, as the task's current category is. Undefined ticks none, as for several tasks. */
  selectedId: string | undefined;
  onPick: (categoryId: string) => void;
  close: () => void;
};

/** Every live category, Inbox first and indented by depth, for moving tasks. */
export const CategoryChooser = ({ selectedId, onPick, close }: CategoryChooserProps) => {
  const categories = useCategories().data ?? [];
  const inbox = categories.find((category) => category.isInbox);
  return (
    <Dialog title="Move To" close={close}>
      {[
        ...(inbox === undefined ? [] : [{ category: inbox, depth: 0 }]),
        ...outline(categories),
      ].map(({ category, depth }) => (
        <button
          key={category.id}
          type="button"
          className={[dialogStyles.row, INDENT_CLASS[Math.min(depth, 3)]].join(' ')}
          onClick={() => {
            close();
            onPick(category.id);
          }}
        >
          {category.isInbox ? (
            <InboxIcon className={dialogStyles.rowIcon} />
          ) : (
            <HashIcon className={dialogStyles.rowIcon} />
          )}
          <span className={dialogStyles.rowLabel}>{category.name}</span>
          {category.id === selectedId && <CheckIcon className={dialogStyles.rowIcon} />}
        </button>
      ))}
    </Dialog>
  );
};

export type TaskMenuProps = {
  task: Task;
  /** Its open sub-tasks, which a duplicate copies too. */
  subTasks: Array<Task>;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
};

/** A task's actions, from its "…" button or a right-click, as the apps' context menu has them. */
export const TaskMenu = ({ task, subTasks, isOpen, onOpenChange }: TaskMenuProps) => {
  const { edit, duplicate, remove } = useEdits();
  const [choosing, setChoosing] = useState<Choosing | undefined>();
  const stopChoosing = () => {
    setChoosing(undefined);
  };
  const isSubTask = task.parentTaskId !== null;

  return (
    <>
      <Menu
        label={`Actions for “${task.title}”`}
        trigger={<EllipsisIcon className={styles.moreIcon} />}
        triggerClassName={styles.more}
        isOpen={isOpen}
        onOpenChange={onOpenChange}
        alignsEnd
        items={[
          {
            label: 'Schedule',
            icon: <CalendarIcon className={styles.menuIcon} />,
            onSelect: () => {
              setChoosing(Choosing.DoDate);
            },
          },
          // A sub-task moves with its parent.
          ...(isSubTask
            ? []
            : [
                {
                  label: 'Move To…',
                  icon: <MoveIcon className={styles.menuIcon} />,
                  onSelect: () => {
                    setChoosing(Choosing.Category);
                  },
                },
              ]),
          {
            label: 'Deadline',
            icon: <FlagIcon className={styles.menuIcon} />,
            onSelect: () => {
              setChoosing(Choosing.Deadline);
            },
          },
          ...[1, 2, 3, 4].map((priority) => ({
            label: `Priority ${String(priority)}`,
            icon: <FlagIcon className={[styles.menuIcon, FLAG_CLASS[priority]].join(' ')} />,
            checked: task.priority === priority,
            separated: priority === 1,
            onSelect: () => {
              edit([task], { priority });
            },
          })),
          {
            label: 'Duplicate Task',
            icon: <DuplicateIcon className={styles.menuIcon} />,
            separated: true,
            onSelect: () => {
              duplicate(task, subTasks);
            },
          },
          {
            label: 'Delete Task',
            icon: <TrashIcon className={styles.menuIcon} />,
            destructive: true,
            onSelect: () => {
              remove([task]);
            },
          },
        ]}
      />
      {(choosing === Choosing.DoDate || choosing === Choosing.Deadline) && (
        <SchedulePicker
          title={choosing === Choosing.DoDate ? 'Do Date' : 'Deadline'}
          value={choosing === Choosing.DoDate ? task.doDate : task.deadline}
          onPick={(date) => {
            edit([task], choosing === Choosing.DoDate ? { doDate: date } : { deadline: date });
          }}
          close={stopChoosing}
        />
      )}
      {choosing === Choosing.Category && (
        <CategoryChooser
          selectedId={task.categoryId}
          onPick={(categoryId) => {
            if (categoryId !== task.categoryId) {
              edit([task], { categoryId });
            }
          }}
          close={stopChoosing}
        />
      )}
    </>
  );
};

export type SubTaskPromptProps = {
  task: Task;
  subTasks: Array<Task>;
  close: () => void;
};

/** Asks whether completing a parent completes its open sub-tasks too, as the apps ask. */
export const SubTaskPrompt = ({ task, subTasks, close }: SubTaskPromptProps) => {
  const { complete } = useEdits();
  const title =
    subTasks.length === 1
      ? 'Complete its sub-task too?'
      : `Complete its ${String(subTasks.length)} sub-tasks too?`;
  return (
    <Dialog title={title} message={`“${task.title}”`} close={close}>
      <div className={dialogStyles.choices}>
        <button
          type="button"
          className={[dialogStyles.choice, dialogStyles.primary].join(' ')}
          onClick={() => {
            close();
            complete(task, subTasks);
          }}
        >
          Complete All
        </button>
        <button
          type="button"
          className={dialogStyles.choice}
          onClick={() => {
            close();
            complete(task);
          }}
        >
          Only This Task
        </button>
        <button type="button" className={dialogStyles.choice} onClick={close}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
};
