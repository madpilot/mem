import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { CheckIcon } from './Icons.js';
import styles from './Menu.module.css';

export type MenuItem = {
  label: string;
  icon?: ReactNode;
  /** Drawn in red, for deleting. */
  destructive?: boolean;
  /** Ticked, as the current priority is. */
  checked?: boolean;
  /** Starts a new group, with a line above it. */
  separated?: boolean;
  onSelect: () => void;
};

export type MenuProps = {
  /** The trigger's accessible name. */
  label: string;
  trigger: ReactNode;
  triggerClassName?: string | undefined;
  items: Array<MenuItem>;
  /** Opens the menu from outside the trigger, as a right-click on a row does. */
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Lines the menu up with the trigger's right edge rather than its left. */
  alignsEnd?: boolean;
};

/** A button that opens a short list of actions, as the apps' menus do. */
export const Menu = ({
  label,
  trigger,
  triggerClassName,
  items,
  isOpen,
  onOpenChange,
  alignsEnd = false,
}: MenuProps) => {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = isOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  const setOpenRef = useRef(setOpen);
  setOpenRef.current = setOpen;
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOutside = (event: MouseEvent) => {
      if (event.target instanceof Node && root.current?.contains(event.target) !== true) {
        setOpenRef.current(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpenRef.current(false);
      }
    };
    document.addEventListener('mousedown', closeOutside);
    window.addEventListener('keydown', closeOnEscape, { capture: true });
    return () => {
      document.removeEventListener('mousedown', closeOutside);
      window.removeEventListener('keydown', closeOnEscape, { capture: true });
    };
  }, [open]);

  return (
    <div className={styles.root} ref={root}>
      <button
        type="button"
        className={triggerClassName}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {trigger}
      </button>
      {open && (
        <div
          className={alignsEnd ? [styles.menu, styles.end].join(' ') : styles.menu}
          role="menu"
          aria-label={label}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.checked}
              className={[
                styles.item,
                item.destructive === true ? styles.destructive : '',
                item.separated === true ? styles.separated : '',
              ].join(' ')}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {item.icon}
              <span className={styles.label}>{item.label}</span>
              {item.checked === true && <CheckIcon className={styles.check} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
