import { MatchKind, parse } from '@mem/parser';
import type { Match } from '@mem/parser';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { SubmitEvent, ReactNode } from 'react';
import { describeDate } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import { useEdits } from '../edits.js';
import { useCategories, useTodayDate } from '../queries.js';
import { newTaskFrom } from '../quick-add.js';
import type { AddPreset } from '../quick-add.js';
import { CalendarIcon, FlagIcon, HashIcon } from './Icons.js';
import styles from './QuickAdd.module.css';

export type QuickAddProps = {
  preset: AddPreset;
  /** Puts quick add away, from Cancel or Escape. */
  close: () => void;
};

type ChipProps = {
  label: string;
  icon?: ReactNode;
  /** The token in the text that set this, which the chip can put back into the title. */
  match: Match | undefined;
  onKeep: (match: Match) => void;
};

const Chip = ({ label, icon, match, onKeep }: ChipProps) => (
  <li className={styles.chip}>
    {icon}
    {label}
    {match !== undefined && (
      <button
        type="button"
        className={styles.keep}
        aria-label={`Keep “${match.text}” in the title`}
        onClick={() => {
          onKeep(match);
        }}
      >
        ×
      </button>
    )}
  </li>
);

/**
 * One line of text, read by the parser as it's typed, with a chip for each thing it found. A chip's
 * × leaves its token in the title instead. Stays open after adding, for the next task.
 */
export const QuickAdd = ({ preset, close }: QuickAddProps) => {
  const { api, now, timeZone, locale } = useDependencies();
  const { failed } = useEdits();
  const queryClient = useQueryClient();
  const categories = useCategories().data ?? [];
  const today = useTodayDate();
  const [text, setText] = useState('');
  const [skip, setSkip] = useState<Array<MatchKind>>([]);
  const [saving, setSaving] = useState(false);

  const draft = parse({
    text,
    now: now(),
    tz: timeZone,
    categories: categories
      .filter((category) => category.archivedAt === null)
      .map(({ id, name }) => ({ id, name })),
    skip,
  });
  const task = newTaskFrom(draft, preset);
  const matched = (kind: MatchKind) => draft.matches.find((match) => match.kind === kind);
  const category = categories.find((candidate) =>
    task.categoryId === undefined ? candidate.isInbox : candidate.id === task.categoryId,
  );
  const keep = (match: Match) => {
    setSkip([...skip, match.kind]);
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
        async () => {
          setText('');
          setSkip([]);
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

  return (
    <form className={styles.form} onSubmit={add}>
      <input
        className={styles.input}
        aria-label="New task"
        placeholder="Task name"
        // Quick add only opens when asked for, so typing should go straight into it.
        autoFocus
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            close();
          }
        }}
      />
      {text !== '' && (
        <ul className={styles.chips} aria-label="What the task will get">
          {category !== undefined && (
            <Chip
              label={category.name}
              icon={<HashIcon className={styles.icon} />}
              match={matched(MatchKind.Category)}
              onKeep={keep}
            />
          )}
          {task.priority !== 3 && (
            <Chip
              label={`Priority ${String(task.priority)}`}
              match={matched(MatchKind.Priority)}
              onKeep={keep}
            />
          )}
          {task.doDate !== undefined && (
            <Chip
              label={describeDate(task.doDate, today, timeZone, locale)}
              icon={<CalendarIcon className={styles.icon} />}
              match={matched(MatchKind.DoDate)}
              onKeep={keep}
            />
          )}
          {task.deadline !== undefined && (
            <Chip
              label={`Due ${describeDate(task.deadline, today, timeZone, locale)}`}
              icon={<FlagIcon className={styles.icon} />}
              match={matched(MatchKind.Deadline)}
              onKeep={keep}
            />
          )}
        </ul>
      )}
      <div className={styles.buttons}>
        <button type="button" className={styles.cancel} onClick={close}>
          Cancel
        </button>
        <button type="submit" className={styles.add} disabled={task.title === '' || saving}>
          Add task
        </button>
      </div>
    </form>
  );
};
