import { useEdits } from '../edits.js';
import { CloseIcon } from './Icons.js';
import styles from './Notice.module.css';

/** The last change's banner over the list, with Undo when it can be taken back. */
export const Notice = () => {
  const { notice, dismiss } = useEdits();
  return (
    <div className={styles.region} role="status">
      {notice !== undefined && (
        <div className={styles.notice}>
          <span className={styles.message}>{notice.message}</span>
          {notice.undo === undefined ? (
            <button type="button" className={styles.dismiss} aria-label="Dismiss" onClick={dismiss}>
              <CloseIcon className={styles.dismissIcon} />
            </button>
          ) : (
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
