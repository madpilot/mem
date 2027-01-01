import { useInfiniteQuery } from '@tanstack/react-query';
import type { InfiniteData, QueryKey } from '@tanstack/react-query';
import type { AuditEventPage } from '../../api.js';
import { Section } from '../../components/Section.js';
import { describeInstant } from '../../dates.js';
import { useDependencies } from '../../dependencies.js';
import { describeAuditEvent } from '../../settings.js';
import styles from './Settings.module.css';

/** The audit log, newest first, a page at a time. */
export const ActivityLog = () => {
  const { api, timeZone, locale } = useDependencies();
  const { data, isLoading, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery<
    AuditEventPage,
    Error,
    InfiniteData<AuditEventPage>,
    QueryKey,
    string | undefined
  >({
    queryKey: ['account', 'audit'],
    queryFn: ({ pageParam }) => api.auditEvents(pageParam),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const events = data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Section title="Activity">
      {isLoading && <p className={styles.note}>Loading…</p>}
      <ul className={styles.list}>
        {events.map((event) => (
          <li key={event.id} className={styles.row}>
            <div className={styles.body}>
              <span className={styles.name}>{describeAuditEvent(event)}</span>
              <span className={styles.meta}>
                {[describeInstant(event.createdAt, timeZone, locale), event.clientId, event.ip]
                  .filter((part) => part !== null)
                  .join(' · ')}
              </span>
              {event.userAgent !== null && <span className={styles.agent}>{event.userAgent}</span>}
            </div>
          </li>
        ))}
      </ul>
      {hasNextPage && (
        <button
          type="button"
          className={styles.secondary}
          disabled={isFetchingNextPage}
          onClick={() => {
            void fetchNextPage();
          }}
        >
          Show older
        </button>
      )}
    </Section>
  );
};
