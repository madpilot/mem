import { faker } from '@faker-js/faker';
import type { Alarm, Category, Place, Task } from '../api.js';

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

type AlarmBase = Omit<Alarm, 'kind' | 'at' | 'anchor' | 'offsetMinutes' | 'placeId' | 'trigger'>;

/** The fields every kind of alarm has, to spread into one. */
export const alarmBase = (overrides: Partial<AlarmBase> = {}): AlarmBase => ({
  id: faker.string.uuid(),
  taskId: faker.string.uuid(),
  isPriority: false,
  snoozedUntil: null,
  createdAt: instant(),
  updatedAt: instant(),
  ...overrides,
});

export const buildPlace = (overrides: Partial<Place> = {}): Place => ({
  id: faker.string.uuid(),
  name: faker.location.city(),
  address: faker.location.streetAddress(),
  latitude: faker.location.latitude(),
  longitude: faker.location.longitude(),
  radiusM: 150,
  createdAt: instant(),
  updatedAt: instant(),
  ...overrides,
});
