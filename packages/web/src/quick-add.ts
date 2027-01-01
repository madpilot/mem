import type { TaskDraft } from '@mem/parser';
import type { NewTask, TaskDate } from './api.js';

/** What a task added from a list gets when the text doesn't say otherwise. */
export type AddPreset = {
  /** Undefined means the Inbox. */
  categoryId?: string;
  doDate?: TaskDate;
  /** Adds a sub-task of this task, which files it in the parent's category. */
  parentTaskId?: string;
};

/** A value picked with a chip, which wins over the text. Wrapped so "none" can be a choice. */
export type Choice<VALUE> = {
  value: VALUE;
};

/** What quick add's chips and fields set beside the text. */
export type Choices = {
  /** Undefined inside means the Inbox. */
  categoryId?: Choice<string | undefined> | undefined;
  priority?: number | undefined;
  doDate?: Choice<TaskDate | null> | undefined;
  deadline?: Choice<TaskDate | null> | undefined;
  notes?: string | undefined;
};

/**
 * The task to create from a parsed line. A chip beats the text, as in the apps, and the text
 * beats the list it was typed in.
 */
export const newTaskFrom = (
  draft: TaskDraft,
  preset: AddPreset,
  choices: Choices = {},
): NewTask => {
  const task: NewTask = { title: draft.title.trim(), priority: choices.priority ?? draft.priority };
  const categoryId =
    choices.categoryId === undefined
      ? (draft.categoryId ?? preset.categoryId)
      : choices.categoryId.value;
  if (categoryId !== undefined) {
    task.categoryId = categoryId;
  }
  const doDate =
    choices.doDate === undefined ? (draft.doDate ?? preset.doDate ?? null) : choices.doDate.value;
  if (doDate !== null) {
    task.doDate = doDate;
  }
  const deadline = choices.deadline === undefined ? draft.deadline : choices.deadline.value;
  if (deadline !== null) {
    task.deadline = deadline;
  }
  const notes = choices.notes?.trim() ?? '';
  if (notes !== '') {
    task.notes = notes;
  }
  if (preset.parentTaskId !== undefined) {
    task.parentTaskId = preset.parentTaskId;
  }
  return task;
};
