import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './Dialog.module.css';

export type DialogProps = {
  title: string;
  /** A line under the title. */
  message?: string;
  close: () => void;
  children: ReactNode;
};

/** A small sheet over the window, for a choice the apps ask with a dialog or menu. */
export const Dialog = ({ title, message, close, children }: DialogProps) => {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', closeOnEscape, { capture: true });
    return () => {
      window.removeEventListener('keydown', closeOnEscape, { capture: true });
    };
  }, [close]);

  return createPortal(
    <div
      className={styles.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          close();
        }
      }}
    >
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label={title}>
        <h2 className={styles.title}>{title}</h2>
        {message !== undefined && <p className={styles.message}>{message}</p>}
        {children}
      </div>
    </div>,
    document.body,
  );
};
