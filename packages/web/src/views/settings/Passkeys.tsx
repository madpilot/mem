import { useQuery } from '@tanstack/react-query';
import { Section } from '../../components/Section.js';
import { describeInstant } from '../../dates.js';
import { useDependencies } from '../../dependencies.js';
import styles from './Settings.module.css';

// The sign-in page names passkeys this recent too, so one added by someone else stands out.
const RECENT_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * The account's passkeys, to look over. Removing one is a server command, so a sign-in alone
 * can't remove the owner's passkeys.
 */
export const Passkeys = () => {
  const { api, now, timeZone, locale } = useDependencies();
  const { data: passkeys, isLoading } = useQuery({
    queryKey: ['account', 'passkeys'],
    queryFn: () => api.passkeys(),
  });
  const recent = (createdAt: string) => now().getTime() - new Date(createdAt).getTime() < RECENT_MS;

  return (
    <Section title="Passkeys">
      <p className={styles.help}>
        If you don’t recognise a passkey, especially a new one, remove it with the passkeys command
        on the server, then check the activity below.
      </p>
      {isLoading && <p className={styles.note}>Loading…</p>}
      {passkeys?.length === 0 && <p className={styles.note}>No passkeys.</p>}
      {passkeys !== undefined && passkeys.length > 0 && (
        <ul className={styles.list}>
          {passkeys.map((passkey) => (
            <li key={passkey.id} className={styles.row}>
              <div className={styles.body}>
                <span className={styles.name}>
                  {passkey.name}
                  {recent(passkey.createdAt) && <span className={styles.badge}>New</span>}
                </span>
                <span className={styles.meta}>
                  {`Added ${describeInstant(passkey.createdAt, timeZone, locale)}`}
                  {' · '}
                  {passkey.lastUsedAt === null
                    ? 'Never used'
                    : `Last used ${describeInstant(passkey.lastUsedAt, timeZone, locale)}`}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
};
