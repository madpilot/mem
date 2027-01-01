import { Link, useSearchParams } from 'react-router';
import type { Task, TaskDate } from '../api.js';
import { dayOf, describeDate } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import { useEdits } from '../edits.js';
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
  subTaskCount?: number;
  /** The parent's title, for a sub-task listed away from its parent. */
  parentTitle?: string | undefined;
  /** Set for a parent whose sub-tasks are listed, to show or hide them. */
  collapse?: RowCollapse | undefined;
};

export type RowCollapse = {
  collapsed: boolean;
  toggle: () => void;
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
  subTaskCount = 0,
  parentTitle,
  collapse,
}: TaskRowProps) => {
  const { timeZone, locale } = useDependencies();
  const { complete } = useEdits();
  const [searchParams] = useSearchParams();
  const today = useTodayDate();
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
    searchParams.get('task') === task.id ? styles.selected : undefined,
  ].join(' ');

  return (
    <li className={rowClass}>
      <button
        type="button"
        className={[styles.check, PRIORITY_CLASS[task.priority]].join(' ')}
        aria-label={`Complete “${task.title}”`}
        onClick={() => {
          complete(task);
        }}
      />
      <div className={styles.body}>
        <div className={styles.line}>
          <Link to={{ search: `?task=${task.id}` }} className={styles.title}>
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
    </li>
  );
};
