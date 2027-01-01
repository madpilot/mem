import { useEffect, useState } from 'react';
import { Dialog } from './Dialog.js';
import { useDependencies } from '../dependencies.js';
import { addDays, firstWeekday, weekStart } from '../schedule.js';
import { ChevronIcon } from './Icons.js';
import { WEEK_EVENT } from './ListKeys.js';
import styles from './WeekStrip.module.css';

export type WeekStripProps = {
  selected: string;
  today: string;
  /** Days with tasks, which get a dot. */
  busy: ReadonlySet<string>;
  onSelect: (day: string) => void;
};

const noon = (day: string) => new Date(`${day}T12:00:00Z`);

/**
 * Seven days at a time, a week at a time, as the apps' Upcoming shows them. The selected day is
 * filled, today is in the accent colour, and a dot marks days with tasks.
 */
export const WeekStrip = ({ selected, today, busy, onSelect }: WeekStripProps) => {
  const { locale } = useDependencies();
  const firstDay = firstWeekday(locale);
  const [start, setStart] = useState(() => weekStart(selected, firstDay));
  const [goingTo, setGoingTo] = useState<string | undefined>();
  const firstStart = weekStart(today, firstDay);

  useEffect(() => {
    const moveWeeks = (event: Event) => {
      if (event instanceof CustomEvent && typeof event.detail === 'number') {
        const weeks = event.detail;
        setStart((current) => {
          const moved = addDays(current, weeks * 7);
          return moved < firstStart ? firstStart : moved;
        });
      }
    };
    window.addEventListener(WEEK_EVENT, moveWeeks);
    return () => {
      window.removeEventListener(WEEK_EVENT, moveWeeks);
    };
  }, [firstStart]);

  const days = [0, 1, 2, 3, 4, 5, 6].map((offset) => addDays(start, offset));
  // A week spanning two months is named by the selected day when it's showing, else by its
  // middle day, the month most of it is in.
  const named = days.includes(selected) ? selected : addDays(start, 3);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });

  const classes = (day: string) => {
    const names = [styles.day];
    if (day === selected) {
      names.push(styles.selected);
    } else if (day === today) {
      names.push(styles.today);
    } else if (day < today) {
      names.push(styles.past);
    }
    return names.join(' ');
  };

  return (
    <div className={styles.strip}>
      <div className={styles.bar}>
        <h2 className={styles.month}>
          <button
            type="button"
            className={styles.monthButton}
            aria-label={`Go to Day, ${format({ month: 'long', year: 'numeric' }).format(noon(named))}`}
            onClick={() => {
              setGoingTo(selected);
            }}
          >
            {format({ month: 'long', year: 'numeric' }).format(noon(named))}
            <ChevronIcon className={styles.monthChevron} />
          </button>
        </h2>
        <button
          type="button"
          className={styles.step}
          aria-label="Previous week"
          disabled={start <= today}
          onClick={() => {
            setStart(addDays(start, -7));
          }}
        >
          <ChevronIcon className={styles.back} />
        </button>
        <button
          type="button"
          className={styles.todayButton}
          onClick={() => {
            setStart(weekStart(today, firstDay));
            onSelect(today);
          }}
        >
          Today
        </button>
        <button
          type="button"
          className={styles.step}
          aria-label="Next week"
          onClick={() => {
            setStart(addDays(start, 7));
          }}
        >
          <ChevronIcon className={styles.forward} />
        </button>
      </div>
      {goingTo !== undefined && (
        <Dialog
          title="Go to Day"
          close={() => {
            setGoingTo(undefined);
          }}
        >
          <form
            className={styles.goTo}
            onSubmit={(event) => {
              event.preventDefault();
              if (goingTo >= today) {
                setStart(weekStart(goingTo, firstDay));
                onSelect(goingTo);
                setGoingTo(undefined);
              }
            }}
          >
            <input
              className={styles.dayField}
              type="date"
              aria-label="Day"
              min={today}
              value={goingTo}
              onChange={(event) => {
                setGoingTo(event.target.value);
              }}
            />
            <button type="submit" className={styles.go} disabled={goingTo < today}>
              Go
            </button>
          </form>
        </Dialog>
      )}
      <div className={styles.week}>
        {days.map((day) => (
          <button
            key={day}
            type="button"
            className={classes(day)}
            aria-label={format({ weekday: 'long', day: 'numeric', month: 'long' }).format(
              noon(day),
            )}
            aria-pressed={day === selected}
            disabled={day < today}
            onClick={() => {
              onSelect(day);
            }}
          >
            <span className={styles.weekday}>{format({ weekday: 'short' }).format(noon(day))}</span>
            <span className={styles.date}>{format({ day: 'numeric' }).format(noon(day))}</span>
            <span className={busy.has(day) ? styles.dot : styles.noDot} />
          </button>
        ))}
      </div>
    </div>
  );
};
