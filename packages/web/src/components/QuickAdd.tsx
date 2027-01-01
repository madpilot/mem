import { parse } from '@mem/parser';
import { useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, SubmitEvent } from 'react';
import type { NewAlarm, TaskDate } from '../api.js';
import { describeTrigger } from '../alarms.js';
import { describeDate } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import { useEdits } from '../edits.js';
import { outline } from '../lists.js';
import { useCategories, usePlaces, useTodayDate } from '../queries.js';
import { newTaskFrom } from '../quick-add.js';
import type { AddPreset, Choices } from '../quick-add.js';
import { SuggestionKind, complete, suggestionsAt } from '../suggestions.js';
import type { CategoryRow, Suggestion } from '../suggestions.js';
import {
  AlarmIcon,
  CalendarIcon,
  CloseIcon,
  FlagIcon,
  HashIcon,
  InboxIcon,
  MoreIcon,
  NotesIcon,
  PinIcon,
} from './Icons.js';
import { Menu } from './Menu.js';
import styles from './QuickAdd.module.css';
import { ReminderSheet } from './Reminders.js';
import { SchedulePicker } from './SchedulePicker.js';

export type QuickAddProps = {
  preset: AddPreset;
  /** Puts quick add away, from Cancel or Escape. */
  close: () => void;
};

/** Which date a schedule picker is open for. */
enum DateField {
  DoDate = 'doDate',
  Deadline = 'deadline',
}

const PRIORITY_CLASS: Record<number, string | undefined> = {
  1: styles.priority1,
  2: styles.priority2,
  3: styles.priority3,
};

type Range = {
  start: number;
  end: number;
};

type HighlightProps = {
  text: string;
  ranges: Array<Range>;
};

/** The text as the input shows it, with each token the parser read drawn in the accent colour. */
const Highlight = ({ text, ranges }: HighlightProps) => {
  const pieces = [];
  let at = 0;
  for (const { start, end } of [...ranges].sort((a, b) => a.start - b.start)) {
    pieces.push(<span key={`t${String(at)}`}>{text.slice(at, start)}</span>);
    pieces.push(
      <mark key={`m${String(start)}`} className={styles.token}>
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  }
  pieces.push(<span key={`t${String(at)}`}>{text.slice(at)}</span>);
  return <>{pieces}</>;
};

/**
 * One line of text, read by the parser as it's typed, as the apps' quick add reads it: tokens it
 * understood are highlighted, `#` and `!!` offer suggestions, and the chips below show and change
 * what the task will get. Stays open after adding, for the next task.
 */
export const QuickAdd = ({ preset, close }: QuickAddProps) => {
  const { api, now, timeZone, locale } = useDependencies();
  const { failed } = useEdits();
  const queryClient = useQueryClient();
  const categories = useCategories().data ?? [];
  const today = useTodayDate();
  const input = useRef<HTMLInputElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [pendingCaret, setPendingCaret] = useState<number | undefined>();
  const [highlighted, setHighlighted] = useState(0);
  const [choices, setChoices] = useState<Choices>({});
  const [showsNotes, setShowsNotes] = useState(false);
  const [picking, setPicking] = useState<DateField | undefined>();
  const [saving, setSaving] = useState(false);
  const [reminders, setReminders] = useState<Array<NewAlarm>>([]);
  const [addingReminder, setAddingReminder] = useState(false);
  const places = usePlaces().data ?? [];

  const live = categories.filter((category) => category.archivedAt === null);
  const inbox = live.find((category) => category.isInbox);
  const rows: Array<CategoryRow> = [
    ...(inbox === undefined ? [] : [{ category: inbox, depth: 0 }]),
    ...outline(categories),
  ];
  const draft = parse({
    text,
    now: now(),
    tz: timeZone,
    categories: live.map(({ id, name }) => ({ id, name })),
  });
  const task = newTaskFrom(draft, preset, choices);
  const category = live.find((candidate) =>
    task.categoryId === undefined ? candidate.isInbox : candidate.id === task.categoryId,
  );
  const query = suggestionsAt(text, caret, rows);
  const suggestions = query?.suggestions ?? [];

  useLayoutEffect(() => {
    if (pendingCaret !== undefined) {
      input.current?.setSelectionRange(pendingCaret, pendingCaret);
      setCaret(pendingCaret);
      setPendingCaret(undefined);
    }
  }, [pendingCaret]);

  const choose = (suggestion: Suggestion) => {
    if (query === undefined) {
      return;
    }
    const completed = complete(text, query, suggestion);
    setText(completed.text);
    setPendingCaret(completed.caret);
    setHighlighted(0);
    // The text now says it, so it wins over an earlier chip choice.
    setChoices(
      suggestion.kind === SuggestionKind.Category
        ? { ...choices, categoryId: undefined }
        : { ...choices, priority: undefined },
    );
  };

  const add = (event: SubmitEvent) => {
    event.preventDefault();
    if (task.title === '' || saving) {
      return;
    }
    setSaving(true);
    api
      .createTask(task)
      .then(
        async (created) => {
          setText('');
          setChoices({});
          setShowsNotes(false);
          setReminders([]);
          try {
            await Promise.all(reminders.map((alarm) => api.createAlarm(created.id, alarm)));
          } catch (error: unknown) {
            failed(error, 'The task was added, but not all of its reminders.');
          }
          await queryClient.invalidateQueries();
        },
        (error: unknown) => {
          failed(error, 'Couldn’t add the task.');
        },
      )
      .finally(() => {
        setSaving(false);
      });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      close();
      return;
    }
    if (suggestions.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setHighlighted((highlighted + step + suggestions.length) % suggestions.length);
      return;
    }
    // While suggestions are listed, Return takes the highlighted one, as in the apps.
    const suggestion = suggestions[Math.min(highlighted, suggestions.length - 1)];
    if ((event.key === 'Enter' || event.key === 'Tab') && suggestion !== undefined) {
      event.preventDefault();
      choose(suggestion);
    }
  };

  const setDate = (field: DateField, date: TaskDate | null) => {
    setChoices(
      field === DateField.DoDate
        ? { ...choices, doDate: { value: date } }
        : { ...choices, deadline: { value: date } },
    );
  };

  const suggestionIcon = (suggestion: Suggestion) => {
    if (suggestion.kind === SuggestionKind.Priority) {
      return (
        <FlagIcon
          className={[styles.suggestionIcon, PRIORITY_CLASS[suggestion.priority ?? 4]].join(' ')}
        />
      );
    }
    return suggestion.category?.isInbox === true ? (
      <InboxIcon className={styles.suggestionIcon} />
    ) : (
      <HashIcon className={styles.suggestionIcon} />
    );
  };

  return (
    <form className={styles.form} onSubmit={add}>
      {suggestions.length > 0 && (
        <ul className={styles.suggestions} role="listbox" aria-label="Suggestions">
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.insert}
              role="option"
              aria-selected={index === highlighted}
              className={
                index === highlighted
                  ? [styles.suggestion, styles.top].join(' ')
                  : styles.suggestion
              }
              onMouseDown={(event) => {
                // Keeps focus in the input, where typing carries on.
                event.preventDefault();
                choose(suggestion);
              }}
            >
              <span className={styles[`indent${String(Math.min(suggestion.depth, 4))}`]} />
              {suggestionIcon(suggestion)}
              {suggestion.label}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.field}>
        <div className={styles.mirror} ref={mirror} aria-hidden="true">
          <Highlight text={text} ranges={draft.matches} />
        </div>
        <input
          ref={input}
          className={styles.input}
          aria-label="New task"
          placeholder="Task name"
          // Quick add only opens when asked for, so typing should go straight into it.
          autoFocus
          autoComplete="off"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setCaret(event.target.selectionStart ?? event.target.value.length);
            setHighlighted(0);
          }}
          onSelect={(event) => {
            setCaret(event.currentTarget.selectionStart ?? 0);
          }}
          onScroll={(event) => {
            if (mirror.current !== null) {
              mirror.current.scrollLeft = event.currentTarget.scrollLeft;
            }
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      {showsNotes && (
        <textarea
          className={styles.notes}
          aria-label="Description"
          placeholder="Description"
          rows={2}
          value={choices.notes ?? ''}
          onChange={(event) => {
            setChoices({ ...choices, notes: event.target.value });
          }}
        />
      )}
      <div className={styles.chips} role="group" aria-label="What the task will get">
        <Menu
          label="More options"
          trigger={<MoreIcon className={styles.moreIcon} />}
          triggerClassName={styles.more}
          items={[
            ...(showsNotes
              ? []
              : [
                  {
                    label: 'Description',
                    icon: <NotesIcon className={styles.menuIcon} />,
                    onSelect: () => {
                      setShowsNotes(true);
                    },
                  },
                ]),
            ...[1, 2, 3, 4].map((priority) => ({
              label: `Priority ${String(priority)}`,
              icon: <FlagIcon className={[styles.menuIcon, PRIORITY_CLASS[priority]].join(' ')} />,
              onSelect: () => {
                setChoices({ ...choices, priority });
              },
            })),
            {
              label: 'Reminders',
              icon: <AlarmIcon className={styles.menuIcon} />,
              onSelect: () => {
                setAddingReminder(true);
              },
            },
            ...(task.deadline === undefined
              ? [
                  {
                    label: 'Deadline',
                    icon: <FlagIcon className={styles.menuIcon} />,
                    onSelect: () => {
                      setPicking(DateField.Deadline);
                    },
                  },
                ]
              : []),
          ]}
        />
        {/* A sub-task files itself in its parent's category. */}
        {preset.parentTaskId === undefined && (
          <label className={styles.chip}>
            {category?.isInbox === false ? (
              <HashIcon className={styles.chipIcon} />
            ) : (
              <InboxIcon className={styles.chipIcon} />
            )}
            <select
              className={styles.select}
              aria-label="Category"
              value={category?.id ?? ''}
              onChange={(event) => {
                const id = event.target.value;
                setChoices({
                  ...choices,
                  categoryId: { value: id === inbox?.id ? undefined : id },
                });
              }}
            >
              {rows.map(({ category: row, depth }) => (
                <option key={row.id} value={row.id}>
                  {`${'\u00a0\u00a0\u00a0'.repeat(depth)}${row.name}`}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          className={styles.chip}
          aria-label="Do date"
          onClick={() => {
            setPicking(DateField.DoDate);
          }}
        >
          <CalendarIcon className={styles.chipIcon} />
          {task.doDate === undefined ? 'Date' : describeDate(task.doDate, today, timeZone, locale)}
        </button>
        {task.priority !== 3 && (
          <span className={[styles.chip, PRIORITY_CLASS[task.priority]].join(' ')}>
            <FlagIcon className={styles.chipIcon} />
            {`Priority ${String(task.priority)}`}
          </span>
        )}
        {task.deadline !== undefined && (
          <button
            type="button"
            className={styles.chip}
            aria-label="Deadline"
            onClick={() => {
              setPicking(DateField.Deadline);
            }}
          >
            <FlagIcon className={styles.chipIcon} />
            {describeDate(task.deadline, today, timeZone, locale)}
          </button>
        )}
        {reminders.map((alarm, index) => {
          const described = describeTrigger(alarm, { places, today, timeZone, locale });
          return (
            // Two reminders can be alike, and none has an ID until the task is saved.
            <span key={index} className={styles.chip}>
              {alarm.kind === 'location' ? (
                <PinIcon className={styles.chipIcon} />
              ) : (
                <AlarmIcon className={styles.chipIcon} />
              )}
              {described}
              <button
                type="button"
                className={styles.removeChip}
                aria-label={`Remove “${described}”`}
                onClick={() => {
                  setReminders(reminders.filter((_, at) => at !== index));
                }}
              >
                <CloseIcon className={styles.removeIcon} />
              </button>
            </span>
          );
        })}
      </div>
      <div className={styles.buttons}>
        <button type="button" className={styles.cancel} onClick={close}>
          Cancel
        </button>
        <button type="submit" className={styles.add} disabled={task.title === '' || saving}>
          Add task
        </button>
      </div>
      {addingReminder && (
        <ReminderSheet
          hasDoDate={task.doDate !== undefined}
          hasDeadline={task.deadline !== undefined}
          onAdd={(alarm) => {
            setReminders([...reminders, alarm]);
          }}
          close={() => {
            setAddingReminder(false);
            input.current?.focus();
          }}
        />
      )}
      {picking !== undefined && (
        <SchedulePicker
          title={picking === DateField.DoDate ? 'Do Date' : 'Deadline'}
          value={(picking === DateField.DoDate ? task.doDate : task.deadline) ?? null}
          onPick={(date) => {
            setDate(picking, date);
          }}
          close={() => {
            setPicking(undefined);
            input.current?.focus();
          }}
        />
      )}
    </form>
  );
};
