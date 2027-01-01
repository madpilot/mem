import { Link } from 'react-router';
import type { Task } from '../api.js';
import { dayOf, describeDate } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import { useEdits } from '../edits.js';
import { useCategoryNames, useTodayDate } from '../queries.js';
import { CalendarIcon, FlagIcon } from './Icons.js';
import styles from './TaskRow.module.css';

export type TaskRowProps = {
  task: Task;
  /** A sub-task, drawn indented under its parent. */
  nested?: boolean;
  /** The list already says the day, so the row needn't. */
  hidesDoDate?: boolean;
  showsCategory?: boolean;
  subTaskCount?: number;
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
  subTaskCount = 0,
}: TaskRowProps) => {
  const { timeZone, locale } = useDependencies();
  const { complete } = useEdits();
  const today = useTodayDate();
  const categoryName = useCategoryNames().get(task.categoryId);
  const late = (date: Task['doDate']) => date !== null && dayOf(date, timeZone) < today;

  return (
    <li className={nested ? [styles.row, styles.nested].join(' ') : styles.row}>
      <button
        type="button"
        className={[styles.check, PRIORITY_CLASS[task.priority]].join(' ')}
        aria-label={`Complete “${task.title}”`}
        onClick={() => {
          complete(task);
        }}
      />
      <div className={styles.body}>
        <Link to={{ search: `?task=${task.id}` }} className={styles.title}>
          {task.title}
        </Link>
        <span className={styles.meta}>
          {task.doDate !== null && !hidesDoDate && (
            <span className={late(task.doDate) ? styles.late : styles.doDate}>
              <CalendarIcon className={styles.icon} />
              {describeDate(task.doDate, today, timeZone, locale)}
            </span>
          )}
          {task.deadline !== null && (
            <span className={styles.deadline}>
              <FlagIcon className={styles.icon} />
              {describeDate(task.deadline, today, timeZone, locale)}
            </span>
          )}
          {subTaskCount > 0 && (
            <span>{subTaskCount === 1 ? '1 sub-task' : `${String(subTaskCount)} sub-tasks`}</span>
          )}
          {showsCategory && categoryName !== undefined && (
            <span className={styles.category}>{`#${categoryName}`}</span>
          )}
        </span>
      </div>
    </li>
  );
};
