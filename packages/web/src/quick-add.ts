import type { TaskDraft } from '@mem/parser';
import type { NewTask, TaskDate } from './api.js';

/** What a task added from a list gets when the text doesn't say otherwise. */
export type AddPreset = {
  /** Undefined means the Inbox. */
  categoryId?: string;
  doDate?: TaskDate;
};

/** The task to create from a parsed line. The text wins over the list it was typed in. */
export const newTaskFrom = (draft: TaskDraft, preset: AddPreset): NewTask => {
  const task: NewTask = { title: draft.title.trim(), priority: draft.priority };
  const categoryId = draft.categoryId ?? preset.categoryId;
  if (categoryId !== undefined) {
    task.categoryId = categoryId;
  }
  const doDate = draft.doDate ?? preset.doDate;
  if (doDate !== undefined) {
    task.doDate = doDate;
  }
  if (draft.deadline !== null) {
    task.deadline = draft.deadline;
  }
  return task;
};
