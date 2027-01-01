import { randomUUID } from 'node:crypto';
import { faker } from '@faker-js/faker';
import type { Schemas } from '@mem/client-ts';

type Task = Schemas['Task'];
type Category = Schemas['Category'];
type Alarm = Schemas['Alarm'];

const instant = () => faker.date.recent().toISOString();

export const buildCategory = (overrides: Partial<Category> = {}): Category => ({
  id: randomUUID(),
  name: faker.word.noun(),
  parentId: null,
  position: 'a0',
  isInbox: false,
  archivedAt: null,
  createdAt: instant(),
  updatedAt: instant(),
  ...overrides,
});

export const buildTask = (overrides: Partial<Task> = {}): Task => {
  const id = overrides.id ?? randomUUID();
  return {
    id,
    shortId: id.slice(0, 6),
    categoryId: randomUUID(),
    parentTaskId: null,
    title: faker.lorem.words(3),
    notes: null,
    priority: 3,
    position: 'a0',
    doDate: null,
    deadline: null,
    completedAt: null,
    recurrenceRule: null,
    recurrenceBasis: null,
    needsParse: false,
    alarms: [],
    createdAt: instant(),
    updatedAt: instant(),
    ...overrides,
  };
};

export const buildAbsoluteAlarm = (taskId: string): Alarm => ({
  id: randomUUID(),
  taskId,
  kind: 'absolute',
  at: { kind: 'instant', instant: '2027-01-04T09:00:00.000Z' },
  isPriority: false,
  snoozedUntil: null,
  createdAt: instant(),
  updatedAt: instant(),
});

export const buildLocationAlarm = (taskId: string): Alarm => ({
  id: randomUUID(),
  taskId,
  kind: 'location',
  placeId: randomUUID(),
  trigger: 'arrive',
  isPriority: false,
  snoozedUntil: null,
  createdAt: instant(),
  updatedAt: instant(),
});
