import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import type { NewAlarm, Place } from '../api.js';
import {
  REMINDER_OFFSETS,
  describeTrigger,
  distance,
  floatingTimeOf,
  reminderSuggestions,
} from '../alarms.js';
import type { ReminderSuggestion } from '../alarms.js';
import { describeDate, localDateOf } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import type { Coordinates } from '../dependencies.js';
import { useEdits } from '../edits.js';
import { usePlaces, useTodayDate } from '../queries.js';
import { Dialog } from './Dialog.js';
import {
  CalendarIcon,
  ClockIcon,
  FlagIcon,
  LocationIcon,
  NextIcon,
  PinIcon,
  PlusIcon,
  SunIcon,
} from './Icons.js';
import styles from './Reminders.module.css';

/** The radius a new place starts with: about a city block, as in the apps. */
const DEFAULT_RADIUS_M = 150;
const MIN_RADIUS_M = 50;
const MAX_RADIUS_M = 5000;

const SUGGESTION_ICONS: Record<string, ReactNode> = {
  'In 5 minutes': <ClockIcon className={styles.icon} />,
  Later: <ClockIcon className={styles.icon} />,
  Tomorrow: <SunIcon className={styles.icon} />,
  'Next week': <NextIcon className={styles.icon} />,
};

type LineProps = {
  icon: ReactNode;
  title: string;
  detail?: string | undefined;
  label?: string;
  isDisabled?: boolean;
  onClick: () => void;
};

/** A row with an icon, a title and a detail on the right, as the apps' sheets draw choices. */
const Line = ({ icon, title, detail, label, isDisabled = false, onClick }: LineProps) => (
  <button
    type="button"
    className={styles.line}
    aria-label={label}
    disabled={isDisabled}
    onClick={onClick}
  >
    <span className={styles.lineIcon}>{icon}</span>
    <span className={styles.lineTitle}>{title}</span>
    {detail !== undefined && <span className={styles.detail}>{detail}</span>}
  </button>
);

type GroupProps = {
  title: string;
  footer?: string | undefined;
  children: ReactNode;
};

const Group = ({ title, footer, children }: GroupProps) => {
  const id = useId();
  return (
    <section className={styles.group} aria-labelledby={id}>
      <h3 id={id} className={styles.groupTitle}>
        {title}
      </h3>
      <div className={styles.rows}>{children}</div>
      {footer !== undefined && <p className={styles.footer}>{footer}</p>}
    </section>
  );
};

/** Where the location picker is in finding the browser. */
enum Finding {
  Locating = 'locating',
  Found = 'found',
  Unavailable = 'unavailable',
}

type Here =
  | { finding: Finding.Locating }
  | { finding: Finding.Found; coordinates: Coordinates }
  | { finding: Finding.Unavailable };

/** What the location picker has chosen. */
enum ChoiceKind {
  Here = 'here',
  Saved = 'saved',
}

type Choice = { kind: ChoiceKind.Here } | { kind: ChoiceKind.Saved; place: Place };

const HERE_SUBTITLE: Record<Finding, string> = {
  [Finding.Locating]: 'Finding you…',
  [Finding.Found]: 'Where you are now',
  [Finding.Unavailable]: 'Location isn’t available',
};

type LocationPickerProps = {
  isPriority: boolean;
  onAdd: (alarm: NewAlarm) => void;
  close: () => void;
};

/**
 * Picks a place for a reminder that goes off on arriving or leaving: where the browser is now, or
 * a saved place. The apps also search addresses on a map; the web leaves that out, since it would
 * send what's typed to a map provider.
 */
const LocationPicker = ({ isPriority, onAdd, close }: LocationPickerProps) => {
  const { api, locate, locale } = useDependencies();
  const { failed } = useEdits();
  const queryClient = useQueryClient();
  const places = usePlaces().data ?? [];
  const [here, setHere] = useState<Here>({ finding: Finding.Locating });
  const [choice, setChoice] = useState<Choice | undefined>();
  const [name, setName] = useState('Current Location');
  const [trigger, setTrigger] = useState<'arrive' | 'leave'>('arrive');
  const [radiusM, setRadiusM] = useState(DEFAULT_RADIUS_M);
  const radiusId = useId();

  useEffect(() => {
    let isCurrent = true;
    void locate().then((coordinates) => {
      if (isCurrent) {
        setHere(
          coordinates === undefined
            ? { finding: Finding.Unavailable }
            : { finding: Finding.Found, coordinates },
        );
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [locate]);

  const placeFor = async (chosen: Choice): Promise<Place | undefined> => {
    if (chosen.kind === ChoiceKind.Saved) {
      if (chosen.place.radiusM === radiusM) {
        return chosen.place;
      }
      return api.updatePlace(chosen.place.id, { radiusM });
    }
    if (here.finding !== Finding.Found) {
      return undefined;
    }
    return api.createPlace({
      name: name.trim(),
      latitude: here.coordinates.latitude,
      longitude: here.coordinates.longitude,
      radiusM,
    });
  };

  const save = () => {
    if (choice === undefined) {
      return;
    }
    close();
    placeFor(choice)
      .then((place) => {
        if (place !== undefined) {
          onAdd({ kind: 'location', placeId: place.id, trigger, isPriority });
        }
        return queryClient.invalidateQueries({ queryKey: ['places'] });
      })
      .catch((error: unknown) => {
        failed(error, 'Couldn’t save the place.');
      });
  };

  const choose = (chosen: Choice) => {
    setChoice(chosen);
    setRadiusM(chosen.kind === ChoiceKind.Saved ? chosen.place.radiusM : DEFAULT_RADIUS_M);
  };

  const isChosen = (id: string | undefined) => {
    if (choice === undefined) {
      return false;
    }
    if (choice.kind === ChoiceKind.Here) {
      return id === undefined;
    }
    return choice.place.id === id;
  };

  return (
    <Dialog title="Location Reminders" close={close}>
      <div className={styles.rows} role="radiogroup" aria-label="Place">
        <button
          type="button"
          role="radio"
          aria-checked={isChosen(undefined)}
          className={styles.line}
          disabled={here.finding !== Finding.Found}
          onClick={() => {
            choose({ kind: ChoiceKind.Here });
          }}
        >
          <span className={styles.lineIcon}>
            <LocationIcon className={styles.icon} />
          </span>
          <span className={styles.lineText}>
            <span className={styles.lineTitle}>Current Location</span>
            <span className={styles.subtitle}>{HERE_SUBTITLE[here.finding]}</span>
          </span>
        </button>
        {places.map((place) => (
          <button
            key={place.id}
            type="button"
            role="radio"
            aria-checked={isChosen(place.id)}
            className={styles.line}
            onClick={() => {
              choose({ kind: ChoiceKind.Saved, place });
            }}
          >
            <span className={styles.lineIcon}>
              <PinIcon className={styles.icon} />
            </span>
            <span className={styles.lineText}>
              <span className={styles.lineTitle}>{place.name}</span>
              {place.address !== null && place.address !== '' && (
                <span className={styles.subtitle}>{place.address}</span>
              )}
            </span>
          </button>
        ))}
      </div>
      {choice !== undefined && (
        <div className={styles.chosen}>
          {choice.kind === ChoiceKind.Here && (
            <input
              className={styles.field}
              aria-label="Place name"
              value={name}
              maxLength={100}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          )}
          <div className={styles.segmented} role="radiogroup" aria-label="Remind me">
            {(['arrive', 'leave'] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={trigger === option}
                className={trigger === option ? styles.segmentOn : styles.segment}
                onClick={() => {
                  setTrigger(option);
                }}
              >
                {option === 'arrive' ? 'Arriving' : 'Leaving'}
              </button>
            ))}
          </div>
          <label className={styles.radius} htmlFor={radiusId}>
            <span>Distance</span>
            <input
              id={radiusId}
              type="range"
              min={MIN_RADIUS_M}
              max={MAX_RADIUS_M}
              step={10}
              value={radiusM}
              onChange={(event) => {
                setRadiusM(Number(event.target.value));
              }}
            />
            <span className={styles.detail}>{distance(radiusM, locale)}</span>
          </label>
        </div>
      )}
      <div className={styles.buttons}>
        <button type="button" className={styles.cancel} onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className={styles.save}
          disabled={choice === undefined || (choice.kind === ChoiceKind.Here && name.trim() === '')}
          onClick={save}
        >
          Save
        </button>
      </div>
    </Dialog>
  );
};

/** Which part of the reminder sheet is open. */
enum Step {
  Times = 'times',
  Location = 'location',
}

/** Which of the sheet's choices is expanded. */
enum Expanded {
  DateTime = 'dateTime',
  BeforeTask = 'beforeTask',
  BeforeDeadline = 'beforeDeadline',
}

export type ReminderSheetProps = {
  /** Offsets before the do date are only offered once there is one. */
  hasDoDate: boolean;
  hasDeadline: boolean;
  onAdd: (alarm: NewAlarm) => void;
  /** Opens straight on the location picker, as the Location chip does. */
  startsWithLocation?: boolean;
  close: () => void;
};

/**
 * Picks when a new reminder goes off: at a suggested or chosen time, relative to the task's
 * dates, or on arriving at or leaving a place. The apps deliver them; the web only sets them.
 */
export const ReminderSheet = ({
  hasDoDate,
  hasDeadline,
  onAdd,
  startsWithLocation = false,
  close,
}: ReminderSheetProps) => {
  const { now, timeZone, locale } = useDependencies();
  const today = useTodayDate();
  const places = usePlaces().data ?? [];
  const [step, setStep] = useState(startsWithLocation ? Step.Location : Step.Times);
  const [expanded, setExpanded] = useState<Expanded | undefined>();
  const [isPriority, setIsPriority] = useState(false);
  const [at, setAt] = useState('');
  const describing = { places, today, timeZone, locale };
  const startOfToday = `${localDateOf(now(), timeZone)}T00:00`;

  if (step === Step.Location) {
    return <LocationPicker isPriority={isPriority} onAdd={onAdd} close={close} />;
  }

  const add = (alarm: NewAlarm) => {
    onAdd(alarm);
    close();
  };

  const toggle = (which: Expanded) => {
    setExpanded(expanded === which ? undefined : which);
  };

  const suggestionDetail = (suggestion: ReminderSuggestion) =>
    describeDate(suggestion.at, today, timeZone, locale);

  const offsets = (anchor: 'do' | 'deadline') =>
    REMINDER_OFFSETS.map((offsetMinutes) => {
      const alarm: NewAlarm = { kind: 'relative', anchor, offsetMinutes, isPriority };
      const title = describeTrigger(alarm, describing);
      return (
        <Line
          key={offsetMinutes}
          icon={<ClockIcon className={styles.icon} />}
          title={title}
          onClick={() => {
            add(alarm);
          }}
        />
      );
    });

  return (
    <Dialog title="Reminders" close={close}>
      <Group title="Suggestions">
        {reminderSuggestions(now(), timeZone).map((suggestion) => (
          <Line
            key={suggestion.title}
            icon={SUGGESTION_ICONS[suggestion.title]}
            title={suggestion.title}
            detail={suggestionDetail(suggestion)}
            onClick={() => {
              add({ kind: 'absolute', at: suggestion.at, isPriority });
            }}
          />
        ))}
      </Group>
      <Group title="Date & Time">
        {expanded === Expanded.DateTime ? (
          <form
            className={styles.dateTime}
            onSubmit={(event) => {
              event.preventDefault();
              // React carries a portal's submit up to the form the sheet was opened from, which
              // in quick add would add the task.
              event.stopPropagation();
              const chosen = floatingTimeOf(at);
              if (chosen !== undefined) {
                add({ kind: 'absolute', at: chosen, isPriority });
              }
            }}
          >
            <input
              className={styles.field}
              type="datetime-local"
              aria-label="Date and time"
              min={startOfToday}
              value={at}
              onChange={(event) => {
                setAt(event.target.value);
              }}
            />
            <button
              type="submit"
              className={styles.save}
              disabled={floatingTimeOf(at) === undefined}
            >
              Add Reminder
            </button>
          </form>
        ) : (
          <Line
            icon={<CalendarIcon className={styles.icon} />}
            title="Add"
            label="Add a date and time"
            onClick={() => {
              toggle(Expanded.DateTime);
            }}
          />
        )}
      </Group>
      <Group
        title="Before Task"
        footer={hasDoDate ? undefined : 'Add a do date to the task first.'}
      >
        <Line
          icon={<PlusIcon className={styles.icon} />}
          title="Add"
          label="Add before the task"
          isDisabled={!hasDoDate}
          onClick={() => {
            toggle(Expanded.BeforeTask);
          }}
        />
        {expanded === Expanded.BeforeTask && offsets('do')}
      </Group>
      {hasDeadline && (
        <Group title="Before Deadline">
          <Line
            icon={<FlagIcon className={styles.icon} />}
            title="Add"
            label="Add before the deadline"
            onClick={() => {
              toggle(Expanded.BeforeDeadline);
            }}
          />
          {expanded === Expanded.BeforeDeadline && offsets('deadline')}
        </Group>
      )}
      <Group title="Location">
        <Line
          icon={<PinIcon className={styles.icon} />}
          title="Add"
          label="Add a location"
          onClick={() => {
            setStep(Step.Location);
          }}
        />
      </Group>
      <Group
        title="Priority"
        footer="Priority reminders are time sensitive, so they come through a Focus."
      >
        <label className={styles.toggle}>
          <span className={styles.lineTitle}>Priority</span>
          <input
            type="checkbox"
            role="switch"
            checked={isPriority}
            onChange={(event) => {
              setIsPriority(event.target.checked);
            }}
          />
        </label>
      </Group>
    </Dialog>
  );
};
