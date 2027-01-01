import { useEdits } from '../edits.js';
import styles from './Notice.module.css';

/** The last change's message at the foot of the window, with Undo when it can be taken back. */
export const Notice = () => {
  const { notice, dismiss } = useEdits();
  return (
    <div className={styles.region} role="status">
      {notice !== undefined && (
        <div className={styles.notice}>
          <span>{notice.message}</span>
          {notice.undo !== undefined && (
            <button
              type="button"
              className={styles.undo}
              onClick={() => {
                notice.undo?.();
                dismiss();
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
};
