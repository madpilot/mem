import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { Alarm, Task, TaskDate } from '../api.js';
import { alarmState, describeTrigger, inactiveReason } from '../alarms.js';
import { dayOf, describeDate } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import { useEdits } from '../edits.js';
import { useCategories, usePlaces, useTodayDate } from '../queries.js';
import { QuickAdd } from './QuickAdd.js';
import { Dialog } from './Dialog.js';
import dialogStyles from './Dialog.module.css';
import {
  AlarmIcon,
  CalendarIcon,
  ChevronIcon,
  CloseIcon,
  EllipsisIcon,
  FlagIcon,
  HashIcon,
  InboxIcon,
  MoveIcon,
  NotesIcon,
  PinIcon,
  PlusIcon,
  PriorityAlarmIcon,
  TrashIcon,
} from './Icons.js';
import { Menu } from './Menu.js';
import { ReminderSheet } from './Reminders.js';
import { SchedulePicker } from './SchedulePicker.js';
import { CategoryChooser, SubTaskPrompt } from './TaskActions.js';
import styles from './TaskDetail.module.css';

export type TaskDetailProps = {
  taskId: string;
  close: () => void;
};

/** Which of the card's sheets is open. */
enum Sheet {
  DoDate = 'doDate',
  Deadline = 'deadline',
  Category = 'category',
  SubTasks = 'subTasks',
  Delete = 'delete',
  Reminder = 'reminder',
  Location = 'location',
}

const FLAG_CLASS: Record<number, string | undefined> = {
  1: styles.flag1,
  2: styles.flag2,
  3: styles.flag3,
};

const CHECK_CLASS: Record<number, string | undefined> = {
  1: styles.check1,
  2: styles.check2,
  3: styles.check3,
};

type RowProps = {
  icon: ReactNode;
  children: ReactNode;
};

/** One field of the card: an icon in the checkbox's column, then its value. */
const Row = ({ icon, children }: RowProps) => (
  <div className={styles.row}>
    <span className={styles.rowIcon}>{icon}</span>
    <div className={styles.rowValue}>{children}</div>
  </div>
);

type ReminderRowProps = {
  alarm: Alarm;
  task: Task;
};

const alarmIcon = (alarm: Alarm) => {
  if (alarm.kind === 'location') {
    return <PinIcon className={styles.icon} />;
  }
  return alarm.isPriority ? (
    <PriorityAlarmIcon className={styles.icon} />
  ) : (
    <AlarmIcon className={styles.icon} />
  );
};

/** A reminder on the card, dimmed with the reason when it won't go off. */
const ReminderRow = ({ alarm, task }: ReminderRowProps) => {
  const { timeZone, locale } = useDependencies();
  const { removeAlarm } = useEdits();
  const today = useTodayDate();
  const places = usePlaces().data ?? [];
  const reason = inactiveReason(alarmState(alarm, task));
  return (
    <Row icon={alarmIcon(alarm)}>
      <div className={styles.reminder}>
        <span className={styles.reminderText}>
          <span className={reason === undefined ? '' : styles.inactive}>
            {describeTrigger(alarm, { places, today, timeZone, locale })}
          </span>
          {reason !== undefined && <span className={styles.reason}>{reason}</span>}
        </span>
        {alarm.isPriority && <span className={styles.reason}>Priority</span>}
        <button
          type="button"
          className={styles.removeReminder}
          aria-label="Delete Reminder"
          onClick={() => {
            removeAlarm(alarm);
          }}
        >
          <CloseIcon className={styles.removeIcon} />
        </button>
      </div>
    </Row>
  );
};

type SubTasksProps = {
  parent: Task;
};

/** The parent's sub-tasks, done and not, with their count and a way to add more. */
const SubTasks = ({ parent }: SubTasksProps) => {
  const { api } = useDependencies();
  const { complete, reopen } = useEdits();
  const [open, setOpen] = useState(true);
  const [adding, setAdding] = useState(false);
  const children =
    useQuery({ queryKey: ['subTasks', parent.id], queryFn: () => api.subTasks(parent.id) }).data ??
    [];
  const done = children.filter((child) => child.completedAt !== null).length;

  return (
    <section className={styles.subTasks} aria-label="Sub-tasks">
      <div className={styles.subTasksHeader}>
        <button
          type="button"
          className={styles.subTasksToggle}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          <ChevronIcon
            className={open ? styles.chevron : [styles.chevron, styles.shut].join(' ')}
          />
          <span className={styles.subTasksTitle}>Sub-tasks</span>
          {children.length > 0 && (
            <span className={styles.progress}>{`${String(done)}/${String(children.length)}`}</span>
          )}
        </button>
        <button
          type="button"
          className={styles.round}
          aria-label="Add Sub-task"
          onClick={() => {
            setOpen(true);
            setAdding(true);
          }}
        >
          <PlusIcon className={styles.roundIcon} />
        </button>
      </div>
      {open && children.length > 0 && (
        <ul className={styles.subTaskList}>
          {children.map((child) => {
            const isDone = child.completedAt !== null;
            return (
              <li key={child.id} className={styles.subTask}>
                <button
                  type="button"
                  className={[
                    styles.check,
                    CHECK_CLASS[child.priority],
                    isDone ? styles.checked : '',
                  ].join(' ')}
                  aria-label={isDone ? `Reopen “${child.title}”` : `Complete “${child.title}”`}
                  onClick={() => {
                    if (isDone) {
                      reopen(child);
                    } else {
                      complete(child);
                    }
                  }}
                />
                <Link
                  to={{ search: `?task=${child.id}` }}
                  className={
                    isDone ? [styles.subTaskTitle, styles.done].join(' ') : styles.subTaskTitle
                  }
                >
                  {child.title}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {adding && (
        <div className={styles.addSubTask}>
          <QuickAdd
            preset={{ parentTaskId: parent.id }}
            close={() => {
              setAdding(false);
            }}
          />
        </div>
      )}
    </section>
  );
};

type CardProps = {
  task: Task;
  close: () => void;
};

const Card = ({ task, close }: CardProps) => {
  const { api, timeZone, locale } = useDependencies();
  const { complete, reopen, edit, remove, addAlarm } = useEdits();
  const today = useTodayDate();
  const categories = useCategories().data ?? [];
  const category = categories.find((candidate) => candidate.id === task.categoryId);
  const parent = useQuery({
    queryKey: ['task', task.parentTaskId],
    queryFn: () => api.task(task.parentTaskId ?? ''),
    enabled: task.parentTaskId !== null,
  }).data;
  const openSubTasks =
    useQuery({
      queryKey: ['subTasks', task.id],
      queryFn: () => api.subTasks(task.id),
      enabled: task.parentTaskId === null,
    }).data?.filter((child) => child.completedAt === null) ?? [];
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes ?? '');
  const [sheet, setSheet] = useState<Sheet | undefined>();
  const isSubTask = task.parentTaskId !== null;
  const isDone = task.completedAt !== null;
  const closeSheet = () => {
    setSheet(undefined);
  };

  // Text is saved when it's done with, not per keystroke, as the apps save it.
  const saveText = () => {
    const trimmed = title.trim();
    // An empty title would be refused by the server, so it keeps the old one.
    if (trimmed !== '' && trimmed !== task.title) {
      edit([task], { title: trimmed });
    }
    if (notes !== (task.notes ?? '')) {
      edit([task], { notes: notes === '' ? null : notes });
    }
  };
  // The inspector can close without a blur, from Escape or another task being picked.
  const saveOnClose = useRef(saveText);
  saveOnClose.current = saveText;
  useEffect(
    () => () => {
      saveOnClose.current();
    },
    [],
  );

  const dateRow = (field: Sheet.DoDate | Sheet.Deadline, date: TaskDate | null) => {
    const label = field === Sheet.DoDate ? 'Do Date' : 'Deadline';
    const tone = date === null ? '' : toneOf(dayOf(date, timeZone), today);
    return (
      <Row
        icon={
          field === Sheet.DoDate ? (
            <CalendarIcon className={[styles.icon, tone].join(' ')} />
          ) : (
            <FlagIcon className={[styles.icon, tone].join(' ')} />
          )
        }
      >
        <button
          type="button"
          className={styles.value}
          aria-label={label}
          onClick={() => {
            setSheet(field);
          }}
        >
          {date === null ? (
            <span className={styles.placeholder}>Date</span>
          ) : (
            describeDate(date, today, timeZone, locale)
          )}
        </button>
      </Row>
    );
  };

  return (
    <>
      <div className={styles.toolbar}>
        <Menu
          label="More"
          trigger={<EllipsisIcon className={styles.roundIcon} />}
          triggerClassName={styles.round}
          alignsEnd
          items={[
            {
              label: 'Delete Task',
              icon: <TrashIcon className={styles.menuIcon} />,
              destructive: true,
              onSelect: () => {
                setSheet(Sheet.Delete);
              },
            },
          ]}
        />
        <button type="button" className={styles.round} aria-label="Close" onClick={close}>
          <CloseIcon className={styles.roundIcon} />
        </button>
      </div>
      <div className={styles.card}>
        {parent !== undefined && (
          <Link
            to={{ search: `?task=${parent.id}` }}
            className={styles.crumb}
            aria-label={`Sub-task of ${parent.title}`}
          >
            {parent.title}
            <ChevronIcon className={styles.crumbChevron} />
          </Link>
        )}
        <div className={styles.heading}>
          <button
            type="button"
            className={[
              styles.check,
              CHECK_CLASS[task.priority],
              isDone ? styles.checked : '',
            ].join(' ')}
            aria-label={isDone ? `Reopen “${task.title}”` : `Complete “${task.title}”`}
            onClick={() => {
              if (isDone) {
                reopen(task);
              } else if (openSubTasks.length > 0) {
                setSheet(Sheet.SubTasks);
              } else {
                complete(task);
              }
            }}
          />
          <textarea
            className={styles.title}
            aria-label="Title"
            placeholder="Task name"
            rows={1}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value.replace(/\n/g, ''));
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            onBlur={saveText}
          />
        </div>
        <Row icon={<NotesIcon className={styles.icon} />}>
          <textarea
            className={styles.notes}
            aria-label="Description"
            placeholder="Description"
            rows={Math.min(Math.max(notes.split('\n').length, 1), 8)}
            value={notes}
            onChange={(event) => {
              setNotes(event.target.value);
            }}
            onBlur={saveText}
          />
        </Row>
        <Row
          icon={
            category?.isInbox === false ? (
              <HashIcon className={styles.icon} />
            ) : (
              <InboxIcon className={styles.icon} />
            )
          }
        >
          <button
            type="button"
            className={styles.value}
            aria-label="Category"
            // A sub-task moves with its parent.
            disabled={isSubTask}
            onClick={() => {
              setSheet(Sheet.Category);
            }}
          >
            {category?.name ?? 'Inbox'}
          </button>
        </Row>
        {dateRow(Sheet.DoDate, task.doDate)}
        {task.deadline !== null && dateRow(Sheet.Deadline, task.deadline)}
        <Row icon={<FlagIcon className={[styles.icon, FLAG_CLASS[task.priority]].join(' ')} />}>
          <Menu
            label="Priority"
            trigger={`Priority ${String(task.priority)}`}
            triggerClassName={styles.value}
            items={[1, 2, 3, 4].map((priority) => ({
              label: `Priority ${String(priority)}`,
              icon: <FlagIcon className={[styles.menuIcon, FLAG_CLASS[priority]].join(' ')} />,
              checked: task.priority === priority,
              onSelect: () => {
                edit([task], { priority });
              },
            }))}
          />
        </Row>
        {task.alarms.map((alarm) => (
          <ReminderRow key={alarm.id} alarm={alarm} task={task} />
        ))}
        <div className={styles.chips}>
          <button
            type="button"
            className={styles.chip}
            onClick={() => {
              setSheet(Sheet.Reminder);
            }}
          >
            <AlarmIcon className={styles.chipIcon} />
            {task.alarms.length === 0 ? 'Reminders' : 'Add Reminder'}
          </button>
          <button
            type="button"
            className={styles.chip}
            onClick={() => {
              setSheet(Sheet.Location);
            }}
          >
            <PinIcon className={styles.chipIcon} />
            Location
          </button>
          {!isSubTask && (
            <button
              type="button"
              className={styles.chip}
              onClick={() => {
                setSheet(Sheet.Category);
              }}
            >
              <MoveIcon className={styles.chipIcon} />
              Move To…
            </button>
          )}
          {task.deadline === null && (
            <button
              type="button"
              className={styles.chip}
              onClick={() => {
                setSheet(Sheet.Deadline);
              }}
            >
              <FlagIcon className={styles.chipIcon} />
              Deadline
            </button>
          )}
        </div>
      </div>
      {/* Sub-tasks nest one level only. */}
      {!isSubTask && <SubTasks parent={task} />}
      {(sheet === Sheet.DoDate || sheet === Sheet.Deadline) && (
        <SchedulePicker
          title={sheet === Sheet.DoDate ? 'Do Date' : 'Deadline'}
          value={sheet === Sheet.DoDate ? task.doDate : task.deadline}
          onPick={(date) => {
            edit([task], sheet === Sheet.DoDate ? { doDate: date } : { deadline: date });
          }}
          close={closeSheet}
        />
      )}
      {(sheet === Sheet.Reminder || sheet === Sheet.Location) && (
        <ReminderSheet
          hasDoDate={task.doDate !== null}
          hasDeadline={task.deadline !== null}
          onAdd={(alarm) => {
            addAlarm(task, alarm);
          }}
          startsWithLocation={sheet === Sheet.Location}
          close={closeSheet}
        />
      )}
      {sheet === Sheet.Category && (
        <CategoryChooser
          selectedId={task.categoryId}
          onPick={(categoryId) => {
            if (categoryId !== task.categoryId) {
              edit([task], { categoryId });
            }
          }}
          close={closeSheet}
        />
      )}
      {sheet === Sheet.SubTasks && (
        <SubTaskPrompt task={task} subTasks={openSubTasks} close={closeSheet} />
      )}
      {sheet === Sheet.Delete && (
        <Dialog title="Delete this task?" close={closeSheet}>
          <div className={dialogStyles.choices}>
            <button
              type="button"
              className={[dialogStyles.choice, dialogStyles.destructive].join(' ')}
              onClick={() => {
                closeSheet();
                remove([task]);
                close();
              }}
            >
              Delete Task
            </button>
            <button type="button" className={dialogStyles.choice} onClick={closeSheet}>
              Cancel
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
};

/** Overdue red, today green, later grey, as the apps colour dates. */
const toneOf = (day: string, today: string): string => {
  if (day < today) {
    return styles.overdue ?? '';
  }
  return (day === today ? styles.today : styles.later) ?? '';
};

/** A task as the apps' inspector shows it: a card of its fields, then its sub-tasks. */
export const TaskDetail = ({ taskId, close }: TaskDetailProps) => {
  const { api } = useDependencies();
  const { data: task, isError } = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => api.task(taskId),
  });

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
    <aside className={styles.inspector} aria-label="Task">
      {task === undefined && !isError && <p className={styles.note}>Loading…</p>}
      {isError && (
        <>
          <div className={styles.toolbar}>
            <button type="button" className={styles.round} aria-label="Close" onClick={close}>
              <CloseIcon className={styles.roundIcon} />
            </button>
          </div>
          <p className={styles.note}>This task couldn’t be opened.</p>
        </>
      )}
      {/* Keyed by task, so opening another starts its text afresh. */}
      {task !== undefined && <Card key={task.id} task={task} close={close} />}
    </aside>
  );
};
