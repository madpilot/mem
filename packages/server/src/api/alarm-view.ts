import type { Selectable } from 'kysely';
import { AlarmKind } from '../db/schema.js';
import type { AlarmsTable } from '../db/schema.js';
import { fromDateColumns } from './dates.js';
import type { components } from './generated/schema.js';

type Alarm = components['schemas']['Alarm'];
type AlarmTime = components['schemas']['AlarmTime'];

export type AlarmRow = Selectable<AlarmsTable>;

/** Thrown when a row breaks the alarms table's kind check, which the database prevents. */
class MalformedAlarmError extends Error {
  override name = 'MalformedAlarmError';
}

const alarmTime = (row: AlarmRow): AlarmTime => {
  const at = fromDateColumns(row.atDate, row.atTime, row.atInstant);
  if (at === null || at.kind === 'floatingDate') {
    throw new MalformedAlarmError(`Alarm ${row.id} has no time`);
  }
  return at;
};

export const toAlarm = (row: AlarmRow): Alarm => {
  const base = {
    id: row.id,
    taskId: row.taskId,
    isPriority: row.isPriority,
    snoozedUntil: row.snoozedUntil?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
  switch (row.kind) {
    case AlarmKind.Absolute:
      return { ...base, kind: 'absolute', at: alarmTime(row) };
    case AlarmKind.Relative:
      if (row.relativeAnchor === null || row.relativeOffsetMinutes === null) {
        throw new MalformedAlarmError(`Alarm ${row.id} has no anchor`);
      }
      return {
        ...base,
        kind: 'relative',
        anchor: row.relativeAnchor,
        offsetMinutes: row.relativeOffsetMinutes,
      };
    case AlarmKind.Location:
      if (row.placeId === null || row.locationTrigger === null) {
        throw new MalformedAlarmError(`Alarm ${row.id} has no place`);
      }
      return { ...base, kind: 'location', placeId: row.placeId, trigger: row.locationTrigger };
  }
};
