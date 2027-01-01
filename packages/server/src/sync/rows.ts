import type { Selectable } from 'kysely';
import { toAlarm } from '../api/alarm-view.js';
import type { AlarmRow } from '../api/alarm-view.js';
import { toCategory } from '../api/categories.js';
import { fromDateColumns } from '../api/dates.js';
import { toFocusProfile } from '../api/focus-profiles.js';
import type { components } from '../api/generated/schema.js';
import { toPlace } from '../api/places.js';
import type { CategoriesTable, FocusProfilesTable, PlacesTable, TasksTable } from '../db/schema.js';

type Schemas = components['schemas'];

export type CategoryRow = Selectable<CategoriesTable>;
export type TaskRow = Selectable<TasksTable>;
export type PlaceRow = Selectable<PlacesTable>;
export type FocusProfileRow = Selectable<FocusProfilesTable>;

type SyncedRow = {
  seq: string;
  fieldClocks: Record<string, string>;
  deletedAt: Date | null;
};

const syncMeta = (row: SyncedRow): Schemas['SyncMeta'] => ({
  seq: row.seq,
  fieldClocks: row.fieldClocks,
  deletedAt: row.deletedAt?.toISOString() ?? null,
});

const syncedTask = (row: TaskRow): Schemas['SyncedTask'] => ({
  id: row.id,
  categoryId: row.categoryId,
  parentTaskId: row.parentTaskId,
  title: row.title,
  notes: row.notes,
  priority: row.priority,
  position: row.position,
  doDate: fromDateColumns(row.doDate, row.doTime, row.doInstant),
  deadline: fromDateColumns(row.deadlineDate, row.deadlineTime, row.deadlineInstant),
  completedAt: row.completedAt?.toISOString() ?? null,
  // Reserved for recurrence. Always null until it's built.
  recurrenceRule: null,
  recurrenceBasis: null,
  needsParse: row.needsParse,
  rawInput: row.rawInput,
  inputAt: row.inputAt?.toISOString() ?? null,
  inputTz: row.inputTz,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export const categoryChange = (row: CategoryRow): Schemas['CategoryChange'] => ({
  entity: 'category',
  row: { ...toCategory(row), ...syncMeta(row) },
});

export const taskChange = (row: TaskRow): Schemas['TaskChange'] => ({
  entity: 'task',
  row: { ...syncedTask(row), ...syncMeta(row) },
});

export const alarmChange = (row: AlarmRow): Schemas['AlarmChange'] => ({
  entity: 'alarm',
  row: { ...toAlarm(row), ...syncMeta(row) },
});

export const placeChange = (row: PlaceRow): Schemas['PlaceChange'] => ({
  entity: 'place',
  row: { ...toPlace(row), ...syncMeta(row) },
});

export const focusProfileChange = (row: FocusProfileRow): Schemas['FocusProfileChange'] => ({
  entity: 'focusProfile',
  row: { ...toFocusProfile(row), ...syncMeta(row) },
});
