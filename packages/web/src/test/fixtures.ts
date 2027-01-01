import { faker } from '@faker-js/faker';
import type { Category, Task } from '../api.js';

const instant = () => faker.date.recent().toISOString();

export const buildCategory = (overrides: Partial<Category> = {}): Category => ({
  id: faker.string.uuid(),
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
  const id = overrides.id ?? faker.string.uuid();
  return {
    id,
    shortId: id.slice(0, 6),
    categoryId: faker.string.uuid(),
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
