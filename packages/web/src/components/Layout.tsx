import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import { NavLink, Outlet, useSearchParams } from 'react-router';
import { useDependencies } from '../dependencies.js';
import { LiveUpdates } from '../live.js';
import { outline } from '../lists.js';
import { useCategories, useOpenTasks, useToday } from '../queries.js';
import { HashIcon, InboxIcon, SettingsIcon, TodayIcon, UpcomingIcon } from './Icons.js';
import styles from './Layout.module.css';
import { Notice } from './Notice.js';
import { TaskDetail } from './TaskDetail.js';

type LinkState = { isActive: boolean };

const linkClass = ({ isActive }: LinkState) =>
  isActive ? [styles.link, styles.active].join(' ') : styles.link;

/** The sidebar of lists and categories beside whichever list is open. */
export const Layout = () => {
  const { api, openSocket, streamUrl, signIn } = useDependencies();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const openTaskId = searchParams.get('task');
  const closeTask = useCallback(() => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('task');
      return next;
    });
  }, [setSearchParams]);
  const categories = useCategories().data ?? [];
  const openTasks = useOpenTasks().data ?? [];
  const todayCount = useToday().data?.tasks.length;
  const inbox = categories.find((category) => category.isInbox);
  const counts = new Map<string, number>();
  for (const task of openTasks) {
    counts.set(task.categoryId, (counts.get(task.categoryId) ?? 0) + 1);
  }

  useEffect(() => {
    const live = new LiveUpdates(openSocket, streamUrl, {
      onChange: () => {
        void queryClient.invalidateQueries();
      },
      onSignedOut: signIn,
    });
    live.start();
    return () => {
      live.stop();
    };
  }, [openSocket, streamUrl, signIn, queryClient]);

  const signOut = async () => {
    await api.signOut();
    signIn();
  };

  return (
    <div className={styles.shell}>
      <nav className={styles.sidebar} aria-label="Lists">
        <ul className={styles.links}>
          <li>
            <NavLink to="/inbox" className={linkClass}>
              <InboxIcon className={styles.icon} />
              <span className={styles.name}>Inbox</span>
              <Count value={inbox === undefined ? undefined : counts.get(inbox.id)} />
            </NavLink>
          </li>
          <li>
            <NavLink to="/today" className={linkClass}>
              <TodayIcon className={styles.icon} />
              <span className={styles.name}>Today</span>
              <Count value={todayCount} />
            </NavLink>
          </li>
          <li>
            <NavLink to="/upcoming" className={linkClass}>
              <UpcomingIcon className={styles.icon} />
              <span className={styles.name}>Upcoming</span>
            </NavLink>
          </li>
        </ul>
        <h2 className={styles.heading}>Categories</h2>
        <ul className={styles.links}>
          {outline(categories).map(({ category, depth }) => (
            <li key={category.id} className={styles[`depth${String(Math.min(depth, 4))}`]}>
              <NavLink to={`/categories/${category.id}`} className={linkClass}>
                <HashIcon className={styles.icon} />
                <span className={styles.name}>{category.name}</span>
                <Count value={counts.get(category.id)} />
              </NavLink>
            </li>
          ))}
        </ul>
        <ul className={[styles.links, styles.foot].join(' ')}>
          <li>
            <NavLink to="/settings" className={linkClass}>
              <SettingsIcon className={styles.icon} />
              <span className={styles.name}>Settings</span>
            </NavLink>
          </li>
        </ul>
        <button type="button" className={styles.signOut} onClick={() => void signOut()}>
          Sign out
        </button>
      </nav>
      <main className={styles.main}>
        <Outlet />
      </main>
      {openTaskId !== null && <TaskDetail taskId={openTaskId} close={closeTask} />}
      <Notice />
    </div>
  );
};

type CountProps = { value: number | undefined };

const Count = ({ value }: CountProps) =>
  value === undefined || value === 0 ? null : <span className={styles.count}>{value}</span>;
