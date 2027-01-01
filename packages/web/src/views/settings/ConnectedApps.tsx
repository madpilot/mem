import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Grant } from '../../api.js';
import { Section } from '../../components/Section.js';
import { describeInstant } from '../../dates.js';
import { useDependencies } from '../../dependencies.js';
import { useEdits } from '../../edits.js';
import styles from './Settings.module.css';

type GrantRowProps = {
  grant: Grant;
};

const GrantRow = ({ grant }: GrantRowProps) => {
  const { api, timeZone, locale } = useDependencies();
  const { failed } = useEdits();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const name = grant.clientName ?? grant.clientId;

  const revoke = () => {
    setRevoking(true);
    api.revokeGrant(grant.id).then(
      () => queryClient.invalidateQueries({ queryKey: ['account'] }),
      (error: unknown) => {
        setRevoking(false);
        setConfirming(false);
        failed(error, `Couldn’t disconnect ${name}.`);
      },
    );
  };

  return (
    <li className={styles.row}>
      <div className={styles.body}>
        <span className={styles.name}>{name}</span>
        <span className={styles.meta}>
          {`Connected ${describeInstant(grant.createdAt, timeZone, locale)}`}
          {' · '}
          {grant.lastUsedAt === null
            ? 'Never used'
            : `Last used ${describeInstant(grant.lastUsedAt, timeZone, locale)}`}
        </span>
        <span className={styles.meta}>{grant.scopes.join(', ')}</span>
      </div>
      {confirming ? (
        <span className={styles.confirm}>
          <button
            type="button"
            className={styles.danger}
            disabled={revoking}
            onClick={revoke}
          >{`Disconnect ${name}`}</button>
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
        <button
          type="button"
          className={styles.secondary}
          onClick={() => {
            setConfirming(true);
          }}
        >
          Disconnect
        </button>
      )}
    </li>
  );
};

/** Every signed-in app and browser, each of which can be signed out from here. */
export const ConnectedApps = () => {
  const { api } = useDependencies();
  const { data: grants, isLoading } = useQuery({
    queryKey: ['account', 'grants'],
    queryFn: () => api.grants(),
  });

  return (
    <Section title="Connected apps">
      <p className={styles.help}>
        Disconnecting an app signs it out at once. Disconnecting mem-web signs out that browser,
        which may be this one.
      </p>
      {isLoading && <p className={styles.note}>Loading…</p>}
      {grants !== undefined && (
        <ul className={styles.list}>
          {grants.map((grant) => (
            <GrantRow key={grant.id} grant={grant} />
          ))}
        </ul>
      )}
    </Section>
  );
};
