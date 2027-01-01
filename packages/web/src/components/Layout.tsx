import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate, useSearchParams } from 'react-router';
import type { Category } from '../api.js';
import { useDependencies } from '../dependencies.js';
import { useEdits } from '../edits.js';
import {
  Click,
  NO_SELECTION,
  clickTask,
  extendSelection,
  stepSelection,
} from '../list-selection.js';
import { SelectionProvider, useSelection, visibleOrder } from '../selection.js';
import { CommandKind } from '../shortcuts.js';
import type { Command } from '../shortcuts.js';
import { toggleStored } from '../stored.js';
import { LiveUpdates } from '../live.js';
import { outline } from '../lists.js';
import { useCategories, useOpenTasks, useToday, useTodayDate } from '../queries.js';
import { useStoredSet } from '../stored.js';
import { AddTaskDialog } from './AddTask.js';
import { BulkBar, Choosing, Choosers } from './BulkActions.js';
import { WEEK_EVENT, useListKeys } from './ListKeys.js';
import {
  AddIcon,
  ArchiveIcon,
  ChevronIcon,
  DayIcon,
  HashIcon,
  InboxIcon,
  SettingsIcon,
  UpcomingIcon,
} from './Icons.js';
import styles from './Layout.module.css';
import { Notice } from './Notice.js';
import { TaskDetail } from './TaskDetail.js';

type LinkState = { isActive: boolean };

const linkClass = ({ isActive }: LinkState) =>
  isActive ? [styles.link, styles.active].join(' ') : styles.link;

type CountProps = { value: number | undefined };

const Count = ({ value }: CountProps) =>
  value === undefined || value === 0 ? null : <span className={styles.count}>{value}</span>;

type ToggleProps = {
  collapsed: boolean;
  /** What the button shows or hides, for its label. */
  what: string;
  onToggle: () => void;
};

const Toggle = ({ collapsed, what, onToggle }: ToggleProps) => (
  <button
    type="button"
    className={collapsed ? [styles.toggle, styles.collapsed].join(' ') : styles.toggle}
    aria-label={`${collapsed ? 'Show' : 'Hide'} ${what}`}
    aria-expanded={!collapsed}
    onClick={onToggle}
  >
    <ChevronIcon className={styles.chevron} />
  </button>
);

type CategoryTreeProps = {
  categories: Array<Category>;
  counts: ReadonlyMap<string, number>;
};

/** The live categories as the apps' sidebar shows them: nested, each parent collapsible. */
const CategoryTree = ({ categories, counts }: CategoryTreeProps) => {
  const [collapsed, toggle] = useStoredSet('collapsedCategories');
  const parentOf = new Map(categories.map((category) => [category.id, category.parentId]));
  const parents = new Set(categories.map((category) => category.parentId));
  const hiddenByCollapse = (category: Category): boolean => {
    let parentId = category.parentId;
    while (parentId !== null) {
      if (collapsed.has(parentId)) {
        return true;
      }
      parentId = parentOf.get(parentId) ?? null;
    }
    return false;
  };

  return (
    <ul className={styles.links}>
      {outline(categories)
        .filter(({ category }) => !hiddenByCollapse(category))
        .map(({ category, depth }) => (
          <li key={category.id} className={styles[`depth${String(Math.min(depth, 4))}`]}>
            <NavLink to={`/categories/${category.id}`} className={linkClass}>
              <HashIcon className={depth === 0 ? styles.icon : styles.nestedIcon} />
              <span className={styles.name}>{category.name}</span>
              <Count value={counts.get(category.id)} />
            </NavLink>
            {parents.has(category.id) && (
              <Toggle
                collapsed={collapsed.has(category.id)}
                what="Sub-categories"
                onToggle={() => {
                  toggle(category.id);
                }}
              />
            )}
          </li>
        ))}
    </ul>
  );
};

const scrollToRow = (id: string | undefined) => {
  if (id !== undefined) {
    document.querySelector(`main [data-task-id="${id}"]`)?.scrollIntoView({ block: 'nearest' });
  }
};

/** The sidebar of lists and categories, the list, and the open task's inspector. */
const Shell = () => {
  const { openSocket, streamUrl, signIn } = useDependencies();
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
  const [sections, toggleSection] = useStoredSet('collapsedSections');
  const [adding, setAdding] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [choosing, setChoosing] = useState<Choosing | undefined>();
  const { selection, pick, click, clear } = useSelection();
  const { completeAll, edit, remove, notice, dismiss } = useEdits();
  const navigate = useNavigate();
  const categories = useCategories().data ?? [];
  const openTasks = useOpenTasks().data ?? [];
  const todayCount = useToday().data?.tasks.length;
  const today = useTodayDate();
  const inbox = categories.find((category) => category.isInbox);
  const archived = categories.filter((category) => category.archivedAt !== null);
  const counts = new Map<string, number>();
  for (const task of openTasks) {
    counts.set(task.categoryId, (counts.get(task.categoryId) ?? 0) + 1);
  }
  // Archived starts collapsed, as in the apps, so its stored state records it being opened.
  const archivedOpen = sections.has('archived');

  const byId = new Map(openTasks.map((task) => [task.id, task]));
  const isBulk = selection.ids.size > 1;
  // The tasks a change applies to: those picked, in list order, or else the open one.
  const targetIds =
    selection.ids.size > 0
      ? [
          ...visibleOrder().filter((id) => selection.ids.has(id)),
          ...[...selection.ids].filter((id) => !visibleOrder().includes(id)),
        ]
      : [openTaskId].filter((id) => id !== null);
  const targets = targetIds.flatMap((id) => byId.get(id) ?? []);
  // A bulk change ends the selection, as the apps leave selection mode after one.
  const changed = () => {
    if (isBulk) {
      clear();
    }
  };
  const chooseFor = (next: Choosing) => {
    if (targets.length > 0) {
      setChoosing(next);
    }
  };

  const perform = (command: Command) => {
    const order = visibleOrder();
    const onKey = selection.anchor ?? openTaskId ?? undefined;
    switch (command.kind) {
      case CommandKind.Step: {
        const next = stepSelection(selection, command.by, order);
        pick(next);
        scrollToRow(next.anchor);
        return;
      }
      case CommandKind.Extend: {
        const next = extendSelection(selection, command.by, order);
        pick(next);
        scrollToRow(next.end ?? next.anchor);
        return;
      }
      case CommandKind.First:
      case CommandKind.Last: {
        const id = command.kind === CommandKind.First ? order[0] : order.at(-1);
        if (id !== undefined) {
          pick(clickTask(NO_SELECTION, id, Click.Plain, order));
          scrollToRow(id);
        }
        return;
      }
      case CommandKind.Open:
        if (onKey !== undefined) {
          pick(clickTask(NO_SELECTION, onKey, Click.Plain, order));
        }
        return;
      case CommandKind.Back:
        if (isBulk) {
          clear();
        } else {
          closeTask();
        }
        return;
      case CommandKind.Delete:
        if (isBulk) {
          chooseFor(Choosing.Delete);
        } else if (targets.length > 0) {
          remove(targets);
          clear();
        }
        return;
      case CommandKind.Complete:
        if (targets.length > 0) {
          completeAll(targets);
          clear();
        }
        return;
      case CommandKind.TogglePicked:
        if (onKey !== undefined) {
          click(onKey, Click.Toggle);
        }
        return;
      case CommandKind.Schedule:
        chooseFor(Choosing.DoDate);
        return;
      case CommandKind.ClearDoDate:
        edit(targets, { doDate: null });
        changed();
        return;
      case CommandKind.Priority:
        edit(targets, { priority: command.priority });
        changed();
        return;
      case CommandKind.ChoosePriority:
        chooseFor(Choosing.Priority);
        return;
      case CommandKind.Move:
        chooseFor(Choosing.Category);
        return;
      case CommandKind.ToggleSubTasks:
        if (onKey !== undefined) {
          toggleStored('collapsedTasks', onKey);
        }
        return;
      case CommandKind.AddInList:
        document.querySelector<HTMLButtonElement>('main [data-add-row]')?.click();
        return;
      case CommandKind.QuickAdd:
        setAdding(true);
        return;
      case CommandKind.ToggleSidebar:
        setSidebarHidden(!sidebarHidden);
        return;
      case CommandKind.Go:
        void navigate(`/${command.destination}`);
        return;
      case CommandKind.Week:
        window.dispatchEvent(new CustomEvent(WEEK_EVENT, { detail: command.by }));
        return;
      case CommandKind.ShowShortcuts:
        setChoosing(Choosing.Shortcuts);
        return;
      case CommandKind.Undo:
        if (notice?.undo !== undefined) {
          notice.undo();
          dismiss();
        }
        return;
      case CommandKind.AwaitDestination:
        return;
    }
  };
  useListKeys(perform);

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

  return (
    <div
      className={[
        styles.shell,
        openTaskId === null ? '' : styles.inspecting,
        sidebarHidden ? styles.sidebarHidden : '',
      ].join(' ')}
    >
      <nav className={styles.sidebar} aria-label="Lists" hidden={sidebarHidden}>
        <button
          type="button"
          className={styles.addTask}
          onClick={() => {
            setAdding(true);
          }}
        >
          <AddIcon className={styles.addIcon} />
          Add task
        </button>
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
              <DayIcon className={styles.icon} day={Number(today.slice(8))} />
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
        <div className={styles.heading}>
          <h2 className={styles.headingText}>My Categories</h2>
          <Toggle
            collapsed={sections.has('categories')}
            what="Categories"
            onToggle={() => {
              toggleSection('categories');
            }}
          />
        </div>
        {!sections.has('categories') && <CategoryTree categories={categories} counts={counts} />}
        {archived.length > 0 && (
          <>
            <div className={styles.heading}>
              <h2 className={styles.headingText}>Archived</h2>
              <Toggle
                collapsed={!archivedOpen}
                what="Archived"
                onToggle={() => {
                  toggleSection('archived');
                }}
              />
            </div>
            {archivedOpen && (
              <ul className={styles.links}>
                {archived.map((category) => (
                  <li key={category.id}>
                    <NavLink to={`/categories/${category.id}`} className={linkClass}>
                      <ArchiveIcon className={styles.nestedIcon} />
                      <span className={styles.name}>{category.name}</span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        <NavLink
          to="/settings"
          className={({ isActive }) =>
            isActive ? [styles.settings, styles.settingsActive].join(' ') : styles.settings
          }
          aria-label="Settings"
        >
          <SettingsIcon />
        </NavLink>
      </nav>
      <main className={styles.main}>
        <Outlet />
      </main>
      {openTaskId !== null && <TaskDetail taskId={openTaskId} close={closeTask} />}
      {adding && (
        <AddTaskDialog
          close={() => {
            setAdding(false);
          }}
        />
      )}
      {isBulk && <BulkBar count={selection.ids.size} choose={chooseFor} done={clear} />}
      <Choosers
        choosing={choosing}
        targets={targets}
        close={() => {
          setChoosing(undefined);
        }}
        changed={changed}
      />
      <Notice />
    </div>
  );
};

export const Layout = () => (
  <SelectionProvider>
    <Shell />
  </SelectionProvider>
);
