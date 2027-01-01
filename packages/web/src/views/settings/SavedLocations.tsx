import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Place } from '../../api.js';
import { distance } from '../../alarms.js';
import { Dialog } from '../../components/Dialog.js';
import dialogStyles from '../../components/Dialog.module.css';
import { Section } from '../../components/Section.js';
import { useDependencies } from '../../dependencies.js';
import { useEdits } from '../../edits.js';
import { useOpenTasks, usePlaces } from '../../queries.js';
import styles from './Settings.module.css';

const deleteMessage = (count: number): string => {
  if (count === 0) {
    return 'No reminders use it.';
  }
  return count === 1
    ? 'Its 1 reminder will be deleted too.'
    : `Its ${String(count)} reminders will be deleted too.`;
};

/** The places location reminders have been set for, each of which can be deleted. */
export const SavedLocations = () => {
  const { api, locale } = useDependencies();
  const { failed } = useEdits();
  const queryClient = useQueryClient();
  const { data: places, isLoading } = usePlaces();
  const tasks = useOpenTasks().data ?? [];
  const [deleting, setDeleting] = useState<Place | undefined>();

  const reminderCount = (place: Place) =>
    tasks
      .flatMap((task) => task.alarms)
      .filter((alarm) => alarm.kind === 'location' && alarm.placeId === place.id).length;

  const remove = (place: Place) => {
    setDeleting(undefined);
    api.deletePlace(place.id).then(
      () => queryClient.invalidateQueries(),
      (error: unknown) => {
        failed(error, `Couldn’t delete ${place.name}.`);
      },
    );
  };

  return (
    <Section title="Saved Locations">
      <p className={styles.help}>
        Places you set location reminders for. The apps set them off as you arrive or leave.
      </p>
      {isLoading && <p className={styles.note}>Loading…</p>}
      {places?.length === 0 && <p className={styles.note}>No saved locations.</p>}
      {places !== undefined && places.length > 0 && (
        <ul className={styles.list}>
          {places.map((place) => (
            <li key={place.id} className={styles.row}>
              <div className={styles.body}>
                <span className={styles.name}>{place.name}</span>
                {place.address !== null && place.address !== '' && (
                  <span className={styles.meta}>{place.address}</span>
                )}
                <span className={styles.meta}>{distance(place.radiusM, locale)}</span>
              </div>
              <button
                type="button"
                className={styles.secondary}
                aria-label={`Delete ${place.name}`}
                onClick={() => {
                  setDeleting(place);
                }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      {deleting !== undefined && (
        <Dialog
          title={`Delete ${deleting.name}?`}
          message={deleteMessage(reminderCount(deleting))}
          close={() => {
            setDeleting(undefined);
          }}
        >
          <div className={dialogStyles.choices}>
            <button
              type="button"
              className={[dialogStyles.choice, dialogStyles.destructive].join(' ')}
              onClick={() => {
                remove(deleting);
              }}
            >
              Delete Location
            </button>
            <button
              type="button"
              className={dialogStyles.choice}
              onClick={() => {
                setDeleting(undefined);
              }}
            >
              Cancel
            </button>
          </div>
        </Dialog>
      )}
    </Section>
  );
};
