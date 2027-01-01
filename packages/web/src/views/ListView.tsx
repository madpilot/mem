import type { ReactNode } from 'react';
import styles from './ListView.module.css';

export type ListViewProps = {
  title: string;
  /** Shown instead of the list while it loads or when it's empty. */
  empty?: string;
  isLoading: boolean;
  isEmpty: boolean;
  children: ReactNode;
};

/** A list's title, then its tasks, or a line saying why there are none. */
export const ListView = ({
  title,
  empty = 'Nothing here.',
  isLoading,
  isEmpty,
  children,
}: ListViewProps) => (
  <>
    <h1 className={styles.title}>{title}</h1>
    {isLoading && <p className={styles.note}>Loading…</p>}
    {!isLoading && isEmpty && <p className={styles.note}>{empty}</p>}
    {!isLoading && !isEmpty && children}
  </>
);
