import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { SubmitEvent } from 'react';
import type { Task } from '../api.js';
import { useDependencies } from '../dependencies.js';
import { useEdits } from '../edits.js';
import { outline } from '../lists.js';
import { useCategories } from '../queries.js';
import { formOf, patchFrom } from '../task-form.js';
import type { DateFields, TaskForm } from '../task-form.js';
import { CloseIcon } from './Icons.js';
import styles from './TaskDetail.module.css';

export type TaskDetailProps = {
  taskId: string;
  close: () => void;
};

type DateInputsProps = {
  label: string;
  value: DateFields;
  onChange: (value: DateFields) => void;
};

const DateInputs = ({ label, value, onChange }: DateInputsProps) => (
  <fieldset className={styles.dates}>
    <legend className={styles.label}>{label}</legend>
    <input
      type="date"
      aria-label={`${label} date`}
      className={styles.input}
      value={value.date}
      onChange={(event) => {
        // A time means nothing without a day, so clearing the day clears it too.
        const date = event.target.value;
        onChange({ date, time: date === '' ? '' : value.time });
      }}
    />
    <input
      type="time"
      aria-label={`${label} time`}
      className={styles.input}
      value={value.time}
      disabled={value.date === ''}
      onChange={(event) => {
        onChange({ ...value, time: event.target.value });
      }}
    />
  </fieldset>
);

type EditorProps = {
  task: Task;
  close: () => void;
};

const Editor = ({ task, close }: EditorProps) => {
  const { api, timeZone } = useDependencies();
  const { complete, remove, failed } = useEdits();
  const queryClient = useQueryClient();
  const categories = useCategories().data ?? [];
  const inbox = categories.find((category) => category.isInbox);
  const [initial] = useState(() => formOf(task, timeZone));
  const [form, setForm] = useState<TaskForm>(initial);
  const [saving, setSaving] = useState(false);
  const isSubTask = task.parentTaskId !== null;

  const save = (event: SubmitEvent) => {
    event.preventDefault();
    const patch = patchFrom(initial, form);
    if (patch === undefined) {
      close();
      return;
    }
    setSaving(true);
    api.updateTask(task.id, patch).then(
      async () => {
        await queryClient.invalidateQueries();
        close();
      },
      (error: unknown) => {
        setSaving(false);
        failed(error, 'Couldn’t save the task.');
      },
    );
  };

  return (
    <form className={styles.form} onSubmit={save}>
      <label className={styles.field}>
        <span className={styles.label}>Title</span>
        <input
          className={styles.input}
          value={form.title}
          required
          onChange={(event) => {
            setForm({ ...form, title: event.target.value });
          }}
        />
      </label>
      <label className={styles.field}>
        <span className={styles.label}>Description</span>
        <textarea
          className={styles.input}
          rows={4}
          value={form.notes}
          onChange={(event) => {
            setForm({ ...form, notes: event.target.value });
          }}
        />
      </label>
      <div className={styles.pair}>
        <label className={styles.field}>
          <span className={styles.label}>Category</span>
          <select
            className={styles.input}
            value={form.categoryId}
            // A sub-task moves with its parent.
            disabled={isSubTask}
            onChange={(event) => {
              setForm({ ...form, categoryId: event.target.value });
            }}
          >
            {inbox !== undefined && <option value={inbox.id}>{inbox.name}</option>}
            {outline(categories).map(({ category, depth }) => (
              <option key={category.id} value={category.id}>
                {`${'\u00a0\u00a0'.repeat(depth)}${category.name}`}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span className={styles.label}>Priority</span>
          <select
            className={styles.input}
            value={form.priority}
            onChange={(event) => {
              setForm({ ...form, priority: Number(event.target.value) });
            }}
          >
            {[1, 2, 3, 4].map((priority) => (
              <option key={priority} value={priority}>{`Priority ${String(priority)}`}</option>
            ))}
          </select>
        </label>
      </div>
      <DateInputs
        label="Do date"
        value={form.doDate}
        onChange={(doDate) => {
          setForm({ ...form, doDate });
        }}
      />
      <DateInputs
        label="Deadline"
        value={form.deadline}
        onChange={(deadline) => {
          setForm({ ...form, deadline });
        }}
      />
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.danger}
          onClick={() => {
            remove(task);
            close();
          }}
        >
          Delete
        </button>
        <span className={styles.spacer} />
        <button
          type="button"
          className={styles.secondary}
          onClick={() => {
            complete(task);
            close();
          }}
        >
          Complete
        </button>
        <button type="button" className={styles.secondary} onClick={close}>
          Cancel
        </button>
        <button type="submit" className={styles.primary} disabled={saving}>
          Save
        </button>
      </div>
    </form>
  );
};

/** A task's fields, in the inspector beside the list, as the apps' split layout shows them. */
export const TaskDetail = ({ taskId, close }: TaskDetailProps) => {
  const { api } = useDependencies();
  const { data: task, isError } = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => api.task(taskId),
  });

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [close]);

  return (
    <aside className={styles.inspector} aria-label="Task">
      <div className={styles.toolbar}>
        <button type="button" className={styles.close} aria-label="Close" onClick={close}>
          <CloseIcon />
        </button>
      </div>
      {task === undefined && !isError && <p className={styles.note}>Loading…</p>}
      {isError && <p className={styles.note}>This task couldn’t be opened.</p>}
      {/* Keyed by the task's version, so an edit from elsewhere starts the form afresh. */}
      {task !== undefined && (
        <Editor key={`${task.id}:${task.updatedAt}`} task={task} close={close} />
      )}
    </aside>
  );
};
