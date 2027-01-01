import type { ReactNode } from 'react';
import { AddTaskRow } from '../components/AddTask.js';
import type { AddPreset } from '../quick-add.js';
import styles from './ListView.module.css';

export type EmptyState = {
  title: string;
  detail?: string;
};

export type ListViewProps = {
  title: string;
  /** How many tasks the list holds, for the line under the title. */
  count?: number | undefined;
  /** Shown instead of the list when it's empty, as the apps word it. */
  empty: EmptyState;
  isLoading: boolean;
  isEmpty: boolean;
  /** Ends the list with "Add task", whose tasks get these unless the text says otherwise. */
  add?: AddPreset;
  children: ReactNode;
};

const taskCount = (count: number) => (count === 1 ? '1 task' : `${String(count)} tasks`);

/** A list's title and count, then its tasks, or a line saying why there are none. */
export const ListView = ({
  title,
  count,
  empty,
  isLoading,
  isEmpty,
  add,
  children,
}: ListViewProps) => (
  <>
    <header className={styles.header}>
      <h1 className={styles.title}>{title}</h1>
      {count !== undefined && <p className={styles.count}>{taskCount(count)}</p>}
    </header>
    {isLoading && <p className={styles.note}>Loading…</p>}
    {!isLoading && isEmpty && (
      <div className={styles.empty}>
        <p className={styles.emptyTitle}>{empty.title}</p>
        {empty.detail !== undefined && <p className={styles.note}>{empty.detail}</p>}
      </div>
    )}
    {!isLoading && !isEmpty && children}
    {!isLoading && add !== undefined && <AddTaskRow preset={add} />}
  </>
);
