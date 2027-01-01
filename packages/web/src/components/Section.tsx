import type { ReactNode } from 'react';
import styles from './Section.module.css';

export type SectionProps = {
  title: string;
  /** A control at the end of the header, such as Overdue's Reschedule. */
  action?: ReactNode;
  /** Greys the title, as Upcoming does for a day with nothing planned. */
  isMuted?: boolean;
  /** Lets a list scroll to this section. */
  id?: string;
  children: ReactNode;
};

export const Section = ({ title, action, isMuted = false, id, children }: SectionProps) => (
  <section className={styles.section} aria-label={title} id={id}>
    <header className={styles.header}>
      <h2 className={isMuted ? [styles.title, styles.muted].join(' ') : styles.title}>{title}</h2>
      {action}
    </header>
    {children}
  </section>
);
