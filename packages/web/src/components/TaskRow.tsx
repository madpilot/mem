import { useState } from 'react';
import { Link } from 'react-router';
import type { MouseEvent } from 'react';
import type { Task, TaskDate } from '../api.js';
import { dayOf, describeDate } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import { useEdits } from '../edits.js';
import { Click } from '../list-selection.js';
import { useSelection } from '../selection.js';
import { useCategories, useTodayDate } from '../queries.js';
import {
  AlarmIcon,
  CalendarIcon,
  ChevronIcon,
  FlagIcon,
  HashIcon,
  InboxIcon,
  ParentIcon,
  SubTasksIcon,
} from './Icons.js';
import { SubTaskPrompt, TaskMenu } from './TaskActions.js';
import styles from './TaskRow.module.css';

export type TaskRowProps = {
  task: Task;
  /** A sub-task, drawn indented under its parent. */
  nested?: boolean;
  /** The list already says the day, so the row needn't. */
  hidesDoDate?: boolean;
  /** For lists that span categories, such as Today. */
  showsCategory?: boolean;
  showsNotes?: boolean;
  /** Its open sub-tasks, counted on the row and asked about when it's completed. */
  subTasks?: Array<Task>;
  /** The parent's title, for a sub-task listed away from its parent. */
  parentTitle?: string | undefined;
  /** Set for a parent whose sub-tasks are listed, to show or hide them. */
  collapse?: RowCollapse | undefined;
  /** Lets the row be dragged to a new place in its list. */
  drag?: RowDrag | undefined;
};

/** The drag data a task row carries: its ID, under a type only mem's drop targets accept. */
export const TASK_DRAG_TYPE = 'application/x-mem-task';

/** Where a dragged task would land, drawn as a line on this row. */
export enum DropLine {
  Above = 'above',
  Below = 'below',
}

export type RowDrag = {
  isDragging: boolean;
  line: DropLine | undefined;
  start: () => void;
  end: () => void;
};

export type RowCollapse = {
  collapsed: boolean;
  toggle: () => void;
};

/** Command-click adds or removes a task and Shift-click picks a range, as on the Mac. */
const clickOf = (event: MouseEvent): Click => {
  if (event.metaKey || event.ctrlKey) {
    return Click.Toggle;
  }
  return event.shiftKey ? Click.Extend : Click.Plain;
};

const PRIORITY_CLASS: Record<number, string | undefined> = {
  1: styles.priority1,
  2: styles.priority2,
  3: styles.priority3,
};

export const TaskRow = ({
  task,
  nested = false,
  hidesDoDate = false,
  showsCategory = false,
  showsNotes = false,
  subTasks = [],
  parentTitle,
  collapse,
  drag,
}: TaskRowProps) => {
  const { timeZone, locale } = useDependencies();
  const { complete } = useEdits();
  const { selection, click } = useSelection();
  const today = useTodayDate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const subTaskCount = subTasks.length;
  const category = useCategories().data?.find((candidate) => candidate.id === task.categoryId);
  // Overdue red, today green, later grey, as the apps colour dates.
  const tone = (date: TaskDate) => {
    const day = dayOf(date, timeZone);
    if (day < today) {
      return styles.overdue;
    }
    return day === today ? styles.today : styles.later;
  };
  const rowClass = [
    styles.row,
    nested ? styles.nested : undefined,
    selection.ids.has(task.id) ? styles.selected : undefined,
    menuOpen ? styles.menuOpen : undefined,
    drag?.isDragging === true ? styles.dragging : undefined,
    drag?.line === DropLine.Above ? styles.dropAbove : undefined,
    drag?.line === DropLine.Below ? styles.dropBelow : undefined,
  ].join(' ');

  return (
    <li
      className={rowClass}
      data-task-id={task.id}
      draggable={drag !== undefined}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', task.title);
        event.dataTransfer.setData(TASK_DRAG_TYPE, task.id);
        drag?.start();
      }}
      onDragEnd={drag?.end}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      <button
        type="button"
        className={[styles.check, PRIORITY_CLASS[task.priority]].join(' ')}
        aria-label={`Complete “${task.title}”`}
        onClick={() => {
          if (subTaskCount > 0) {
            setAsking(true);
          } else {
            complete(task);
          }
        }}
      />
      <div className={styles.body}>
        <div className={styles.line}>
          <Link
            to={{ search: `?task=${task.id}` }}
            className={styles.title}
            onClick={(event) => {
              event.preventDefault();
              click(task.id, clickOf(event));
            }}
          >
            {task.title}
          </Link>
          {collapse !== undefined && (
            <button
              type="button"
              className={
                collapse.collapsed ? [styles.toggle, styles.collapsed].join(' ') : styles.toggle
              }
              aria-label={collapse.collapsed ? 'Show Sub-tasks' : 'Hide Sub-tasks'}
              aria-expanded={!collapse.collapsed}
              onClick={collapse.toggle}
            >
              <ChevronIcon className={styles.chevron} />
            </button>
          )}
          <span className={styles.actions}>
            <TaskMenu
              task={task}
              subTasks={subTasks}
              isOpen={menuOpen}
              onOpenChange={setMenuOpen}
            />
          </span>
        </div>
        {showsNotes && task.notes !== null && task.notes !== '' && (
          <span className={styles.notes}>{task.notes}</span>
        )}
        <span className={styles.details}>
          {subTaskCount > 0 && (
            <span className={styles.detail} aria-label={`${String(subTaskCount)} open sub-tasks`}>
              <SubTasksIcon className={styles.icon} />
              {subTaskCount}
            </span>
          )}
          {task.doDate !== null && !hidesDoDate && (
            <span className={[styles.detail, tone(task.doDate)].join(' ')}>
              <CalendarIcon className={styles.icon} />
              {describeDate(task.doDate, today, timeZone, locale)}
            </span>
          )}
          {task.deadline !== null && (
            <span className={[styles.detail, tone(task.deadline)].join(' ')}>
              <FlagIcon className={styles.icon} />
              {describeDate(task.deadline, today, timeZone, locale)}
            </span>
          )}
          {task.alarms.length > 0 && (
            <span className={styles.detail} aria-label="Has a reminder">
              <AlarmIcon className={styles.icon} />
            </span>
          )}
          {parentTitle !== undefined && (
            <span className={styles.detail}>
              <ParentIcon className={styles.icon} />
              {parentTitle}
            </span>
          )}
          {showsCategory && category !== undefined && (
            <span className={[styles.detail, styles.category].join(' ')}>
              {category.name}
              {category.isInbox ? (
                <InboxIcon className={styles.icon} />
              ) : (
                <HashIcon className={styles.icon} />
              )}
            </span>
          )}
        </span>
      </div>
      {asking && (
        <SubTaskPrompt
          task={task}
          subTasks={subTasks}
          close={() => {
            setAsking(false);
          }}
        />
      )}
    </li>
  );
};
