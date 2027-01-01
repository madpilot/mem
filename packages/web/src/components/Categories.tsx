import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { DragEvent, SubmitEvent } from 'react';
import { NavLink } from 'react-router';
import type { Category } from '../api.js';
import { categoryDrop, dropDepths, removingSubtree } from '../category-moves.js';
import { useDependencies } from '../dependencies.js';
import { useEdits } from '../edits.js';
import { outline } from '../lists.js';
import type { OutlineRow } from '../lists.js';
import { useCategories, useOpenTasks } from '../queries.js';
import { gapAt } from '../reorder.js';
import { nameTaken } from '../settings.js';
import { useStoredSet } from '../stored.js';
import styles from './Categories.module.css';
import { Dialog } from './Dialog.js';
import dialogStyles from './Dialog.module.css';
import { ArchiveIcon, ChevronIcon, EllipsisIcon, HashIcon, PlusIcon, TrashIcon } from './Icons.js';
import layoutStyles from './Layout.module.css';
import { Menu } from './Menu.js';
import { TASK_DRAG_TYPE } from './TaskRow.js';

/** How far each level of the outline is indented, in pixels, as the apps' sidebar indents. */
const INDENT = 18;

const DEPTH_CLASS: Record<number, string | undefined> = {
  1: layoutStyles.depth1,
  2: layoutStyles.depth2,
  3: layoutStyles.depth3,
  4: layoutStyles.depth4,
};

const LINE_CLASS: Record<number, string | undefined> = {
  1: styles.line1,
  2: styles.line2,
  3: styles.line3,
  4: styles.line4,
};

type LinkState = { isActive: boolean };

const linkClass = ({ isActive }: LinkState) =>
  isActive ? [layoutStyles.link, layoutStyles.active].join(' ') : layoutStyles.link;

type ToggleProps = {
  collapsed: boolean;
  /** What the button shows or hides, for its label. */
  what: string;
  onToggle: () => void;
};

const Toggle = ({ collapsed, what, onToggle }: ToggleProps) => (
  <button
    type="button"
    className={
      collapsed ? [layoutStyles.toggle, layoutStyles.collapsed].join(' ') : layoutStyles.toggle
    }
    aria-label={`${collapsed ? 'Show' : 'Hide'} ${what}`}
    aria-expanded={!collapsed}
    onClick={onToggle}
  >
    <ChevronIcon className={layoutStyles.chevron} />
  </button>
);

/** A category being added, under an optional parent, or one being edited. */
type Draft = {
  editing: Category | undefined;
  parentId: string | null;
};

type EditorProps = {
  draft: Draft;
  categories: Array<Category>;
  close: () => void;
};

/** Names a category and picks its parent, as the apps' category editor does. */
const CategoryEditor = ({ draft, categories, close }: EditorProps) => {
  const { api } = useDependencies();
  const { failed } = useEdits();
  const queryClient = useQueryClient();
  const [name, setName] = useState(draft.editing?.name ?? '');
  const [parentId, setParentId] = useState(draft.parentId ?? '');
  const trimmed = name.trim();
  const taken = nameTaken(categories, trimmed, draft.editing?.id);
  // A category can't sit under itself or anything beneath it, and the Inbox has no children.
  const parents =
    draft.editing === undefined
      ? outline(categories)
      : removingSubtree(draft.editing.id, outline(categories));

  const save = (event: SubmitEvent) => {
    event.preventDefault();
    if (trimmed === '' || taken) {
      return;
    }
    const parent = parentId === '' ? null : parentId;
    const saved =
      draft.editing === undefined
        ? api.createCategory({ name: trimmed, ...(parent === null ? {} : { parentId: parent }) })
        : api.updateCategory(draft.editing.id, {
            ...(trimmed === draft.editing.name ? {} : { name: trimmed }),
            ...(parent === draft.editing.parentId ? {} : { parentId: parent }),
          });
    close();
    saved
      .finally(() => queryClient.invalidateQueries())
      .catch((error: unknown) => {
        failed(error, 'Couldn’t save the category.');
      });
  };

  return (
    <Dialog title={draft.editing === undefined ? 'Add Category' : 'Edit Category'} close={close}>
      <form className={styles.editor} onSubmit={save}>
        <input
          className={styles.field}
          aria-label="Name"
          placeholder="Name"
          // The editor only opens when asked for, so typing should go straight into it.
          autoFocus
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        {taken && (
          <p className={styles.error}>{`Another category is already called ${trimmed}.`}</p>
        )}
        <label className={styles.parent}>
          Parent
          <select
            className={styles.field}
            value={parentId}
            onChange={(event) => {
              setParentId(event.target.value);
            }}
          >
            <option value="">None</option>
            {parents.map(({ category, depth }) => (
              <option key={category.id} value={category.id}>
                {`${'\u00a0\u00a0\u00a0'.repeat(depth)}${category.name}`}
              </option>
            ))}
          </select>
        </label>
        <div className={styles.buttons}>
          <button type="button" className={styles.cancel} onClick={close}>
            Cancel
          </button>
          <button type="submit" className={styles.save} disabled={trimmed === '' || taken}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
};

type DeletePromptProps = {
  category: Category;
  categories: Array<Category>;
  close: () => void;
};

/** Confirms a delete, saying where the category's tasks and sub-categories go. */
const DeletePrompt = ({ category, categories, close }: DeletePromptProps) => {
  const { removeCategory } = useEdits();
  const tasks = (useOpenTasks().data ?? []).filter((task) => task.categoryId === category.id);
  const children = categories.filter((candidate) => candidate.parentId === category.id);
  const target =
    categories.find((candidate) => candidate.id === category.parentId) ??
    categories.find((candidate) => candidate.isInbox);
  const consequences = [
    tasks.length === 0
      ? ''
      : `${tasks.length === 1 ? 'Its task moves' : `Its ${String(tasks.length)} tasks move`} to ${target?.name ?? 'Inbox'}.`,
    children.length === 0
      ? ''
      : `${children.length === 1 ? 'Its sub-category moves' : `Its ${String(children.length)} sub-categories move`} up a level.`,
  ]
    .filter((part) => part !== '')
    .join(' ');

  return (
    <Dialog
      title={`Delete ${category.name}?`}
      {...(consequences === '' ? {} : { message: consequences })}
      close={close}
    >
      <div className={dialogStyles.choices}>
        <button
          type="button"
          className={[dialogStyles.choice, dialogStyles.destructive].join(' ')}
          onClick={() => {
            close();
            removeCategory(category);
          }}
        >
          Delete Category
        </button>
        <button type="button" className={dialogStyles.choice} onClick={close}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
};

type CategoryItemProps = {
  row: OutlineRow;
  count: number | undefined;
  isParent: boolean;
  collapsed: boolean;
  toggle: () => void;
  edit: (draft: Draft) => void;
  askToDelete: (category: Category) => void;
  lineClass: string;
  dragStart: (event: DragEvent) => void;
  dragEnd: () => void;
  /** A dragged task is over the category, which would take it if it were dropped. */
  isTaskTarget: boolean;
  taskOver: (event: DragEvent) => void;
  taskLeave: (event: DragEvent) => void;
  taskDrop: (event: DragEvent) => void;
};

const CategoryItem = ({
  row,
  count,
  isParent,
  collapsed,
  toggle,
  edit,
  askToDelete,
  lineClass,
  dragStart,
  dragEnd,
  isTaskTarget,
  taskOver,
  taskLeave,
  taskDrop,
}: CategoryItemProps) => {
  const { archiveCategory } = useEdits();
  const [menuOpen, setMenuOpen] = useState(false);
  const { category, depth } = row;
  return (
    <li
      className={[
        DEPTH_CLASS[Math.min(depth, 4)] ?? '',
        styles.item,
        lineClass,
        isTaskTarget ? styles.taskTarget : '',
      ].join(' ')}
      data-category-id={category.id}
      draggable
      onDragStart={dragStart}
      onDragEnd={dragEnd}
      onDragOver={taskOver}
      onDragLeave={taskLeave}
      onDrop={taskDrop}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      <NavLink to={`/categories/${category.id}`} className={linkClass}>
        <HashIcon className={depth === 0 ? layoutStyles.icon : layoutStyles.nestedIcon} />
        <span className={layoutStyles.name}>{category.name}</span>
        {count !== undefined && count > 0 && <span className={layoutStyles.count}>{count}</span>}
      </NavLink>
      <span className={menuOpen ? [styles.actions, styles.shown].join(' ') : styles.actions}>
        <Menu
          label={`Actions for “${category.name}”`}
          trigger={<EllipsisIcon className={styles.moreIcon} />}
          triggerClassName={layoutStyles.toggle}
          isOpen={menuOpen}
          onOpenChange={setMenuOpen}
          alignsEnd
          items={[
            {
              label: 'Edit',
              onSelect: () => {
                edit({ editing: category, parentId: category.parentId });
              },
            },
            {
              label: 'Add Sub-category',
              icon: <PlusIcon className={styles.menuIcon} />,
              onSelect: () => {
                edit({ editing: undefined, parentId: category.id });
              },
            },
            {
              label: 'Archive',
              icon: <ArchiveIcon className={styles.menuIcon} />,
              onSelect: () => {
                archiveCategory(category, true);
              },
            },
            {
              label: 'Delete',
              icon: <TrashIcon className={styles.menuIcon} />,
              destructive: true,
              separated: true,
              onSelect: () => {
                askToDelete(category);
              },
            },
          ]}
        />
      </span>
      {isParent && <Toggle collapsed={collapsed} what="Sub-categories" onToggle={toggle} />}
    </li>
  );
};

type Dragging = {
  category: Category;
  depth: number;
  /** Where the pointer started. Moving right of it nests the category deeper. */
  startX: number;
};

type Dropping = {
  gap: number;
  depth: number;
};

export type CategoriesProps = {
  /** Open tasks in each category, by its ID. */
  counts: ReadonlyMap<string, number>;
};

/**
 * The sidebar's categories as the apps list them: nested and collapsible, reordered and
 * re-parented by dragging, with actions in a menu, and the archived ones at the foot.
 */
export const Categories = ({ counts }: CategoriesProps) => {
  const { isHidden, moveCategory, archiveCategory, edit } = useEdits();
  const openTasks = useOpenTasks().data ?? [];
  const categories = (useCategories().data ?? []).filter((category) => !isHidden(category.id));
  const [sections, toggleSection] = useStoredSet('collapsedSections');
  const [collapsed, toggle] = useStoredSet('collapsedCategories');
  const [draft, setDraft] = useState<Draft | undefined>();
  const [deleting, setDeleting] = useState<Category | undefined>();
  const [dragging, setDragging] = useState<Dragging | undefined>();
  const [dropping, setDropping] = useState<Dropping | undefined>();
  const [taskTarget, setTaskTarget] = useState<string | undefined>();
  const archived = categories.filter((category) => category.archivedAt !== null);
  // Archived starts collapsed, as in the apps, so its stored state records it being opened.
  const archivedOpen = sections.has('archived');
  const parents = new Set(categories.map((category) => category.parentId));

  // The children of a collapsed category are hidden.
  let hiddenBelow: number | undefined;
  const rows = outline(categories).filter(({ category, depth }) => {
    if (hiddenBelow !== undefined) {
      if (depth > hiddenBelow) {
        return false;
      }
      hiddenBelow = undefined;
    }
    if (collapsed.has(category.id)) {
      hiddenBelow = depth;
    }
    return true;
  });
  const remaining = dragging === undefined ? rows : removingSubtree(dragging.category.id, rows);

  const onDragOver = (event: DragEvent<HTMLUListElement>) => {
    if (dragging === undefined) {
      return;
    }
    const stays = new Set(remaining.map(({ category }) => category.id));
    const middles = [...event.currentTarget.querySelectorAll<HTMLElement>('li[data-category-id]')]
      .filter((item) => stays.has(item.dataset.categoryId ?? ''))
      .map((item) => {
        const { top, height } = item.getBoundingClientRect();
        return top + height / 2;
      });
    const gap = gapAt(middles, event.clientY);
    const { lowest, highest } = dropDepths(gap, remaining);
    const levels = Math.round((event.clientX - dragging.startX) / INDENT);
    event.preventDefault();
    setDropping({ gap, depth: Math.min(Math.max(dragging.depth + levels, lowest), highest) });
  };

  const onDrop = (event: DragEvent<HTMLUListElement>) => {
    event.preventDefault();
    if (dragging !== undefined && dropping !== undefined) {
      moveCategory(
        dragging.category,
        categoryDrop(dropping.gap, dropping.depth, remaining),
        categories,
      );
    }
    setDragging(undefined);
    setDropping(undefined);
  };

  // Only the type is readable until the drop, so the task itself is looked up then.
  const isTaskDrag = (event: DragEvent) =>
    dragging === undefined && event.dataTransfer.types.includes(TASK_DRAG_TYPE);

  const taskOver = (category: Category) => (event: DragEvent) => {
    if (!isTaskDrag(event)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setTaskTarget(category.id);
  };

  const taskLeave = (event: DragEvent) => {
    // Moving onto the row's own icon or name leaves the row, but not the target.
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setTaskTarget(undefined);
  };

  const taskDrop = (category: Category) => (event: DragEvent) => {
    if (!isTaskDrag(event)) {
      return;
    }
    event.preventDefault();
    setTaskTarget(undefined);
    const taskId = event.dataTransfer.getData(TASK_DRAG_TYPE);
    const task = openTasks.find((candidate) => candidate.id === taskId);
    if (task !== undefined && task.categoryId !== category.id) {
      edit([task], { categoryId: category.id });
    }
  };

  // The line sits on the top of the row below the gap, or the bottom of the last row.
  const lineClassFor = (id: string): string => {
    if (dropping === undefined) {
      return '';
    }
    const index = remaining.findIndex(({ category }) => category.id === id);
    const indent = LINE_CLASS[Math.min(dropping.depth, 4)] ?? '';
    if (index === dropping.gap) {
      return [styles.dropAbove, indent].join(' ');
    }
    if (index === remaining.length - 1 && dropping.gap === remaining.length) {
      return [styles.dropBelow, indent].join(' ');
    }
    return '';
  };

  return (
    <>
      <div className={layoutStyles.heading}>
        <h2 className={layoutStyles.headingText}>My Categories</h2>
        <button
          type="button"
          className={layoutStyles.toggle}
          aria-label="Add Category"
          onClick={() => {
            setDraft({ editing: undefined, parentId: null });
          }}
        >
          <PlusIcon className={layoutStyles.chevron} />
        </button>
        <Toggle
          collapsed={sections.has('categories')}
          what="Categories"
          onToggle={() => {
            toggleSection('categories');
          }}
        />
      </div>
      {!sections.has('categories') && (
        <ul className={layoutStyles.links} onDragOver={onDragOver} onDrop={onDrop}>
          {rows.map((row) => (
            <CategoryItem
              key={row.category.id}
              row={row}
              count={counts.get(row.category.id)}
              isParent={parents.has(row.category.id)}
              collapsed={collapsed.has(row.category.id)}
              toggle={() => {
                toggle(row.category.id);
              }}
              edit={setDraft}
              askToDelete={setDeleting}
              lineClass={lineClassFor(row.category.id)}
              dragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', row.category.name);
                setDragging({ category: row.category, depth: row.depth, startX: event.clientX });
              }}
              dragEnd={() => {
                setDragging(undefined);
                setDropping(undefined);
              }}
              isTaskTarget={taskTarget === row.category.id}
              taskOver={taskOver(row.category)}
              taskLeave={taskLeave}
              taskDrop={taskDrop(row.category)}
            />
          ))}
        </ul>
      )}
      {archived.length > 0 && (
        <>
          <div className={layoutStyles.heading}>
            <h2 className={layoutStyles.headingText}>Archived</h2>
            <Toggle
              collapsed={!archivedOpen}
              what="Archived"
              onToggle={() => {
                toggleSection('archived');
              }}
            />
          </div>
          {archivedOpen && (
            <ul className={layoutStyles.links}>
              {archived.map((category) => (
                <li key={category.id} className={styles.item}>
                  <NavLink to={`/categories/${category.id}`} className={linkClass}>
                    <ArchiveIcon className={layoutStyles.nestedIcon} />
                    <span className={layoutStyles.name}>{category.name}</span>
                  </NavLink>
                  <span className={styles.actions}>
                    <Menu
                      label={`Actions for “${category.name}”`}
                      trigger={<EllipsisIcon className={styles.moreIcon} />}
                      triggerClassName={layoutStyles.toggle}
                      alignsEnd
                      items={[
                        {
                          label: 'Unarchive',
                          onSelect: () => {
                            archiveCategory(category, false);
                          },
                        },
                      ]}
                    />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {draft !== undefined && (
        <CategoryEditor
          draft={draft}
          categories={categories}
          close={() => {
            setDraft(undefined);
          }}
        />
      )}
      {deleting !== undefined && (
        <DeletePrompt
          category={deleting}
          categories={categories}
          close={() => {
            setDeleting(undefined);
          }}
        />
      )}
    </>
  );
};
