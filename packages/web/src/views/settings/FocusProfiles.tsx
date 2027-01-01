import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { SubmitEvent } from 'react';
import type { FocusProfile, FocusProfilePatch } from '../../api.js';
import { Section } from '../../components/Section.js';
import { useDependencies } from '../../dependencies.js';
import { useEdits } from '../../edits.js';
import { outline } from '../../lists.js';
import { useCategories, useCategoryNames } from '../../queries.js';
import { hiddenByParent, hiddenSummary, nameTaken } from '../../settings.js';
import styles from './Settings.module.css';

const PROFILES_KEY = ['focusProfiles'];

type EditorProps = {
  /** Undefined for a new profile. */
  profile: FocusProfile | undefined;
  profiles: Array<FocusProfile>;
  close: () => void;
};

const Editor = ({ profile, profiles, close }: EditorProps) => {
  const { api } = useDependencies();
  const { failed } = useEdits();
  const queryClient = useQueryClient();
  const categories = useCategories().data ?? [];
  const inbox = categories.find((category) => category.isInbox);
  const rows = [
    ...(inbox === undefined ? [] : [{ category: inbox, depth: 0 }]),
    ...outline(categories),
  ];
  const [name, setName] = useState(profile?.name ?? '');
  const [hidden, setHidden] = useState<ReadonlySet<string>>(
    new Set(profile?.hiddenCategoryIds ?? []),
  );
  const [notify, setNotify] = useState(profile?.notifyOnActivate ?? false);
  const [saving, setSaving] = useState(false);
  const inherited = hiddenByParent(categories, hidden);
  const trimmed = name.trim();
  const taken = nameTaken(profiles, trimmed, profile?.id);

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

  const toggle = (id: string, hide: boolean) => {
    const next = new Set(hidden);
    if (hide) {
      next.add(id);
    } else {
      next.delete(id);
    }
    setHidden(next);
  };

  const save = (event: SubmitEvent) => {
    event.preventDefault();
    if (trimmed === '' || taken) {
      return;
    }
    // A category hidden by its parent isn't stored, so unhiding the parent shows it again.
    const hiddenCategoryIds = [...hidden].filter((id) => !inherited.has(id));
    let write: Promise<FocusProfile>;
    if (profile === undefined) {
      write = api.createFocusProfile({
        name: trimmed,
        hiddenCategoryIds,
        notifyOnActivate: notify,
      });
    } else {
      const patch = changes(profile, trimmed, hiddenCategoryIds, notify);
      if (Object.keys(patch).length === 0) {
        close();
        return;
      }
      write = api.updateFocusProfile(profile.id, patch);
    }
    setSaving(true);
    write.then(
      async () => {
        await queryClient.invalidateQueries({ queryKey: PROFILES_KEY });
        close();
      },
      (error: unknown) => {
        setSaving(false);
        failed(error, 'Couldn’t save the profile.');
      },
    );
  };

  return (
    <div className={styles.backdrop}>
      <form
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label={profile === undefined ? 'New profile' : 'Edit profile'}
        onSubmit={save}
      >
        <label className={styles.field}>
          <span className={styles.label}>Name</span>
          <input
            className={styles.input}
            value={name}
            required
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          {taken && <span className={styles.error}>Another profile already has this name.</span>}
        </label>
        <fieldset className={styles.categories}>
          <legend className={styles.label}>Hide</legend>
          {rows.map(({ category, depth }) => {
            const byParent = inherited.has(category.id);
            return (
              <label key={category.id} className={styles[`depth${String(Math.min(depth, 4))}`]}>
                <input
                  type="checkbox"
                  checked={byParent || hidden.has(category.id)}
                  disabled={byParent}
                  onChange={(event) => {
                    toggle(category.id, event.target.checked);
                  }}
                />
                {category.name}
              </label>
            );
          })}
          <span className={styles.help}>Hiding a category hides the categories inside it too.</span>
        </fieldset>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={notify}
            onChange={(event) => {
              setNotify(event.target.checked);
            }}
          />
          Summarise Today
        </label>
        <span className={styles.help}>
          When a Focus turns this profile on, a notification says how many tasks are left for Today.
        </span>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={close}>
            Cancel
          </button>
          <button
            type="submit"
            className={styles.primary}
            disabled={saving || trimmed === '' || taken}
          >
            Save
          </button>
        </div>
      </form>
    </div>
  );
};

/** Only what changed, so saving doesn't undo an edit made on another device meanwhile. */
const changes = (
  profile: FocusProfile,
  name: string,
  hiddenCategoryIds: Array<string>,
  notifyOnActivate: boolean,
): FocusProfilePatch => {
  const patch: FocusProfilePatch = {};
  if (name !== profile.name) {
    patch.name = name;
  }
  const before = new Set(profile.hiddenCategoryIds);
  if (hiddenCategoryIds.length !== before.size || hiddenCategoryIds.some((id) => !before.has(id))) {
    patch.hiddenCategoryIds = hiddenCategoryIds;
  }
  if (notifyOnActivate !== profile.notifyOnActivate) {
    patch.notifyOnActivate = notifyOnActivate;
  }
  return patch;
};

type ProfileRowProps = {
  profile: FocusProfile;
  edit: () => void;
};

const ProfileRow = ({ profile, edit }: ProfileRowProps) => {
  const { api, locale } = useDependencies();
  const { failed } = useEdits();
  const queryClient = useQueryClient();
  const names = useCategoryNames();
  const [confirming, setConfirming] = useState(false);

  const remove = () => {
    api.deleteFocusProfile(profile.id).then(
      () => queryClient.invalidateQueries({ queryKey: PROFILES_KEY }),
      (error: unknown) => {
        setConfirming(false);
        failed(error, 'Couldn’t delete the profile.');
      },
    );
  };

  return (
    <li className={styles.row}>
      <div className={styles.body}>
        <span className={styles.name}>{profile.name}</span>
        <span className={styles.meta}>{hiddenSummary(profile, names, locale)}</span>
      </div>
      {confirming ? (
        <span className={styles.confirm}>
          <button type="button" className={styles.danger} onClick={remove}>
            {`Delete ${profile.name}`}
          </button>
          <button
            type="button"
            className={styles.secondary}
            onClick={() => {
              setConfirming(false);
            }}
          >
            Cancel
          </button>
        </span>
      ) : (
        <span className={styles.confirm}>
          <button type="button" className={styles.secondary} onClick={edit}>
            Edit
          </button>
          <button
            type="button"
            className={styles.secondary}
            onClick={() => {
              setConfirming(true);
            }}
          >
            Delete
          </button>
        </span>
      )}
    </li>
  );
};

type Editing = {
  profile: FocusProfile | undefined;
};

/** Profiles that hide categories while a Focus is on, edited here and used on the devices. */
export const FocusProfiles = () => {
  const { api } = useDependencies();
  const { data: profiles, isLoading } = useQuery({
    queryKey: PROFILES_KEY,
    queryFn: () => api.focusProfiles(),
  });
  const [editing, setEditing] = useState<Editing | undefined>();

  return (
    <Section title="Focus profiles">
      <p className={styles.help}>
        A profile hides categories while a Focus is on, such as Work while you’re driving. To use
        one, add a mem Focus filter to a Focus on your iPhone or Mac. A Focus linked to a deleted
        profile stops hiding anything.
      </p>
      {isLoading && <p className={styles.note}>Loading…</p>}
      {profiles !== undefined && (
        <ul className={styles.list}>
          {profiles.map((profile) => (
            <ProfileRow
              key={profile.id}
              profile={profile}
              edit={() => {
                setEditing({ profile });
              }}
            />
          ))}
        </ul>
      )}
      <button
        type="button"
        className={styles.secondary}
        onClick={() => {
          setEditing({ profile: undefined });
        }}
      >
        New profile
      </button>
      {editing !== undefined && (
        <Editor
          profile={editing.profile}
          profiles={profiles ?? []}
          close={() => {
            setEditing(undefined);
          }}
        />
      )}
    </Section>
  );
};
