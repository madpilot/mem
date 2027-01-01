import { parse } from '@mem/parser';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import type { TaskDate } from '../api.js';
import { dayOf, describeDate } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import { useTodayDate } from '../queries.js';
import { QuickDate, firstWeekday, monthGrid, quickDay } from '../schedule.js';
import {
  CalendarIcon,
  ChevronIcon,
  CloseIcon,
  DayIcon,
  NoDateIcon,
  NextIcon,
  SunIcon,
} from './Icons.js';
import styles from './SchedulePicker.module.css';

export type SchedulePickerProps = {
  /** "Do Date" or "Deadline". */
  title: string;
  value: TaskDate | null;
  onPick: (date: TaskDate | null) => void;
  close: () => void;
};

type QuickRowProps = {
  name: string;
  icon: ReactNode;
  detail?: string | undefined;
  onClick: () => void;
};

const QuickRow = ({ name, icon, detail, onClick }: QuickRowProps) => (
  <button type="button" className={styles.quick} onClick={onClick}>
    {icon}
    <span className={styles.quickName}>{name}</span>
    {detail !== undefined && <span className={styles.quickDetail}>{detail}</span>}
  </button>
);

const timeOf = (date: TaskDate | null): string | undefined =>
  date?.kind === 'floatingDateTime' ? date.time : undefined;

/** The start of the next hour, which the apps offer when a time is first turned on. */
const nextHour = (now: Date): string => `${String((now.getHours() + 1) % 24).padStart(2, '0')}:00`;

/**
 * Picks a do date or deadline as the apps' Schedule sheet does: typed text read by the parser,
 * quick picks that apply at once, or a day on the calendar with an optional time.
 */
export const SchedulePicker = ({ title, value, onPick, close }: SchedulePickerProps) => {
  const { now, timeZone, locale } = useDependencies();
  const today = useTodayDate();
  const [typed, setTyped] = useState('');
  const [day, setDay] = useState(value === null ? today : dayOf(value, timeZone));
  const [shown, setShown] = useState(day.slice(0, 7));
  const [time, setTime] = useState(timeOf(value));
  const typedDate =
    typed.trim() === ''
      ? null
      : parse({ text: typed, now: now(), tz: timeZone, categories: [] }).doDate;
  const [year = 0, month = 1] = shown.split('-').map(Number);
  const firstDay = firstWeekday(locale);
  const weeks = monthGrid(year, month, firstDay);
  const weekdays = weeks[1]?.map((cell) =>
    cell === null
      ? ''
      : new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' }).format(
          new Date(`${cell}T12:00:00Z`),
        ),
  );
  const pick = (date: TaskDate | null) => {
    onPick(date);
    close();
  };
  const pickDay = (quick: QuickDate) => {
    pick({ kind: 'floatingDate', date: quickDay(quick, today) });
  };
  const shortDay = (quick: QuickDate) =>
    new Intl.DateTimeFormat(
      locale,
      quick === QuickDate.NextMonth
        ? { day: 'numeric', month: 'short', timeZone: 'UTC' }
        : { weekday: 'short', timeZone: 'UTC' },
    ).format(new Date(`${quickDay(quick, today)}T12:00:00Z`));
  const moveMonth = (by: number) => {
    const moved = new Date(Date.UTC(year, month - 1 + by, 1));
    setShown(
      `${String(moved.getUTCFullYear())}-${String(moved.getUTCMonth() + 1).padStart(2, '0')}`,
    );
  };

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

  // In a portal, so Return in its fields can't submit a form it was opened from.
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
        <header className={styles.header}>
          <button type="button" className={styles.round} aria-label="Cancel" onClick={close}>
            <CloseIcon className={styles.roundIcon} />
          </button>
          <h2 className={styles.title}>{title}</h2>
          <button
            type="button"
            className={styles.done}
            onClick={() => {
              pick(
                time === undefined
                  ? { kind: 'floatingDate', date: day }
                  : { kind: 'floatingDateTime', date: day, time },
              );
            }}
          >
            Done
          </button>
        </header>
        <div className={styles.group}>
          <input
            className={styles.typed}
            aria-label={`Type a ${title.toLowerCase()}`}
            placeholder={`Type a ${title.toLowerCase()}`}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && typedDate !== null) {
                event.preventDefault();
                pick(typedDate);
              }
            }}
          />
          {typedDate !== null && (
            <button
              type="button"
              className={styles.parsed}
              onClick={() => {
                pick(typedDate);
              }}
            >
              ↵ {describeDate(typedDate, today, timeZone, locale)}
            </button>
          )}
        </div>
        <div className={styles.group}>
          <QuickRow
            name="Today"
            icon={<DayIcon className={styles.today} day={Number(today.slice(8))} />}
            detail={shortDay(QuickDate.Today)}
            onClick={() => {
              pickDay(QuickDate.Today);
            }}
          />
          <QuickRow
            name="Tomorrow"
            icon={<SunIcon className={styles.tomorrow} />}
            detail={shortDay(QuickDate.Tomorrow)}
            onClick={() => {
              pickDay(QuickDate.Tomorrow);
            }}
          />
          <QuickRow
            name="Next Week"
            icon={<NextIcon className={styles.later} />}
            detail={shortDay(QuickDate.NextWeek)}
            onClick={() => {
              pickDay(QuickDate.NextWeek);
            }}
          />
          <QuickRow
            name="Next Month"
            icon={<CalendarIcon className={styles.later} />}
            detail={shortDay(QuickDate.NextMonth)}
            onClick={() => {
              pickDay(QuickDate.NextMonth);
            }}
          />
          {value !== null && (
            <QuickRow
              name="No Date"
              icon={<NoDateIcon className={styles.none} />}
              onClick={() => {
                pick(null);
              }}
            />
          )}
        </div>
        <div className={styles.group}>
          <div className={styles.month}>
            <span className={styles.monthName}>
              {new Intl.DateTimeFormat(locale, {
                month: 'long',
                year: 'numeric',
                timeZone: 'UTC',
              }).format(new Date(Date.UTC(year, month - 1, 1)))}
            </span>
            <button
              type="button"
              className={[styles.step, styles.back].join(' ')}
              aria-label="Previous month"
              onClick={() => {
                moveMonth(-1);
              }}
            >
              <ChevronIcon className={styles.stepIcon} />
            </button>
            <button
              type="button"
              className={[styles.step, styles.forward].join(' ')}
              aria-label="Next month"
              onClick={() => {
                moveMonth(1);
              }}
            >
              <ChevronIcon className={styles.stepIcon} />
            </button>
          </div>
          <table className={styles.calendar}>
            <thead>
              <tr>
                {weekdays?.map((weekday, index) => (
                  // Narrow weekday names repeat, such as T for Tuesday and Thursday.
                  <th key={index} className={styles.weekday}>
                    {weekday}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weeks.map((week) => (
                <tr key={week.find((cell) => cell !== null) ?? ''}>
                  {week.map((cell, index) => (
                    <td key={cell ?? `pad-${String(index)}`}>
                      {cell !== null && (
                        <button
                          type="button"
                          className={[
                            styles.day,
                            cell === day ? styles.selected : undefined,
                            cell === today ? styles.isToday : undefined,
                          ].join(' ')}
                          aria-pressed={cell === day}
                          aria-label={new Intl.DateTimeFormat(locale, {
                            dateStyle: 'full',
                            timeZone: 'UTC',
                          }).format(new Date(`${cell}T12:00:00Z`))}
                          onClick={() => {
                            setDay(cell);
                          }}
                        >
                          {Number(cell.slice(8))}
                        </button>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <label className={styles.timeRow}>
            <span>Time</span>
            <input
              type="checkbox"
              role="switch"
              checked={time !== undefined}
              onChange={(event) => {
                setTime(event.target.checked ? nextHour(now()) : undefined);
              }}
            />
          </label>
          {time !== undefined && (
            <label className={styles.timeRow}>
              <span>At</span>
              <input
                type="time"
                className={styles.time}
                value={time}
                onChange={(event) => {
                  setTime(event.target.value);
                }}
              />
            </label>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
