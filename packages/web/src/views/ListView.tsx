import type { ReactNode } from 'react';
import { QuickAdd } from '../components/QuickAdd.js';
import type { AddPreset } from '../quick-add.js';
import styles from './ListView.module.css';

export type ListViewProps = {
  title: string;
  /** Shown instead of the list while it loads or when it's empty. */
  empty?: string;
  isLoading: boolean;
  isEmpty: boolean;
  /** Offers quick add, whose tasks get these unless the text says otherwise. */
  add?: AddPreset;
  children: ReactNode;
};

/** A list's title, then its tasks, or a line saying why there are none. */
export const ListView = ({
  title,
  empty = 'Nothing here.',
  isLoading,
  isEmpty,
  add,
  children,
}: ListViewProps) => (
  <>
    <h1 className={styles.title}>{title}</h1>
    {add !== undefined && <QuickAdd preset={add} />}
    {isLoading && <p className={styles.note}>Loading…</p>}
    {!isLoading && isEmpty && <p className={styles.note}>{empty}</p>}
    {!isLoading && !isEmpty && children}
  </>
);
