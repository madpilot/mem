import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { SignedOutError } from './api.js';
import type { Alarm, Category, CategoryPatch, NewAlarm, Task, TaskDate, TaskPatch } from './api.js';
import { copyOfAlarm } from './alarms.js';
import { categoryPosition } from './category-moves.js';
import type { CategoryDrop } from './category-moves.js';
import { DeferredDeletes } from './deferred-deletes.js';
import { useDependencies } from './dependencies.js';
import { taskCount } from './lists.js';

/** A line at the foot of the window, with Undo when the change can be taken back. */
export type Notice = {
  message: string;
  undo?: () => void;
};

/** Changes to tasks and categories, with Undo for those that can be taken back. */
export type Edits = {
  /** Deletes a category once Undo has gone, moving its tasks up as the server does. */
  removeCategory: (category: Category) => void;
  archiveCategory: (category: Category, archived: boolean) => void;
  /** Moves a category where a drag dropped it, among `categories`, the whole tree. */
  moveCategory: (category: Category, drop: CategoryDrop, categories: Array<Category>) => void;
  /** True while a task or category is being completed or deleted, so lists leave it out. */
  isHidden: (id: string) => boolean;
  /** Completes the task, and these open sub-tasks of it with it. */
  complete: (task: Task, subTasks?: Array<Task>) => void;
  /** Completes each task on its own, as completing a bulk selection does. */
  completeAll: (tasks: Array<Task>) => void;
  /** Changes the same fields on each task, as the row menu and a bulk selection do. */
  edit: (tasks: Array<Task>, patch: TaskPatch) => void;
  addAlarm: (task: Task, alarm: NewAlarm) => void;
  /** Deletes a reminder, with Undo adding it back. */
  removeAlarm: (alarm: Alarm) => void;
  /** Copies the task and its reminders beside itself, with copies of these sub-tasks under it. */
  duplicate: (task: Task, subTasks: Array<Task>) => void;
  remove: (tasks: Array<Task>) => void;
  /** Moves each task's do date to `date`, as Today's Reschedule does with the overdue ones. */
  reschedule: (tasks: Array<Task>, date: TaskDate) => void;
  /** Reopens a completed task, as its ticked check does in the detail. */
  reopen: (task: Task) => void;
  /** Reports a failed write, or sends the browser to sign in if that's why it failed. */
  failed: (error: unknown, message: string) => void;
  notice: Notice | undefined;
  dismiss: () => void;
};

const EditsContext = createContext<Edits | undefined>(undefined);

export const useEdits = (): Edits => {
  const edits = useContext(EditsContext);
  if (edits === undefined) {
    throw new Error('useEdits needs an EditsProvider above it.');
  }
  return edits;
};

type EditsProviderProps = {
  children: ReactNode;
};

export const EditsProvider = ({ children }: EditsProviderProps) => {
  const { api, signIn, undoWindowMs, now } = useDependencies();
  const queryClient = useQueryClient();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<Notice | undefined>();

  const hide = (id: string) => {
    setHidden((current) => new Set(current).add(id));
  };
  const show = (id: string) => {
    setHidden((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  };
  // Shown again only once the lists have been refetched, so the task doesn't flash back first.
  const refreshThenShow = async (id: string) => {
    await queryClient.invalidateQueries();
    show(id);
  };

  const failed = (error: unknown, message: string) => {
    if (error instanceof SignedOutError) {
      signIn();
      return;
    }
    setNotice({ message });
  };

  // The timers outlive renders, so the callback they call reads the latest handlers through a ref.
  const settledRef = useRef<(id: string, error: unknown) => void>(() => undefined);
  settledRef.current = (id, error) => {
    if (error !== undefined) {
      show(id);
      failed(error, 'Couldn’t delete the task.');
      return;
    }
    void refreshThenShow(id);
  };
  const deletesRef = useRef<DeferredDeletes | undefined>(undefined);
  deletesRef.current ??= new DeferredDeletes(
    (id, keepalive) => api.deleteTask(id, keepalive),
    undoWindowMs,
    (id, error) => {
      settledRef.current(id, error);
    },
  );

  const categorySettledRef = useRef<(id: string, error: unknown) => void>(() => undefined);
  categorySettledRef.current = (id, error) => {
    if (error !== undefined) {
      show(id);
      failed(error, 'Couldn’t delete the category.');
      return;
    }
    void refreshThenShow(id);
  };
  const categoryDeletesRef = useRef<DeferredDeletes | undefined>(undefined);
  categoryDeletesRef.current ??= new DeferredDeletes(
    (id, keepalive) => api.deleteCategory(id, keepalive),
    undoWindowMs,
    (id, error) => {
      categorySettledRef.current(id, error);
    },
  );

  useEffect(() => {
    const flush = () => {
      deletesRef.current?.flush();
      categoryDeletesRef.current?.flush();
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  useEffect(() => {
    if (notice === undefined) {
      return;
    }
    const timer = setTimeout(() => {
      setNotice(undefined);
    }, undoWindowMs);
    return () => {
      clearTimeout(timer);
    };
  }, [notice, undoWindowMs]);

  const complete = (task: Task, subTasks: Array<Task> = []) => {
    const ids = [task.id, ...subTasks.map((subTask) => subTask.id)];
    ids.forEach(hide);
    api.completeTask(task.id, subTasks.length > 0).then(
      async () => {
        await queryClient.invalidateQueries();
        ids.forEach(show);
        setNotice({
          message: subTasks.length > 0 ? 'Tasks completed' : 'Task completed',
          undo: () => {
            Promise.all(ids.map((id) => api.reopenTask(id))).then(
              () => queryClient.invalidateQueries(),
              (error: unknown) => {
                failed(error, 'Couldn’t reopen the task.');
              },
            );
          },
        });
      },
      (error: unknown) => {
        ids.forEach(show);
        failed(error, 'Couldn’t complete the task.');
      },
    );
  };

  const completeAll = (tasks: Array<Task>) => {
    const ids = tasks.map((task) => task.id);
    ids.forEach(hide);
    Promise.all(ids.map((id) => api.completeTask(id))).then(
      async () => {
        await queryClient.invalidateQueries();
        ids.forEach(show);
        setNotice({
          message: ids.length === 1 ? 'Task completed' : `${taskCount(ids.length)} completed`,
          undo: () => {
            Promise.all(ids.map((id) => api.reopenTask(id))).then(
              () => queryClient.invalidateQueries(),
              (error: unknown) => {
                failed(error, 'Couldn’t reopen the tasks.');
              },
            );
          },
        });
      },
      async (error: unknown) => {
        await queryClient.invalidateQueries();
        ids.forEach(show);
        failed(error, 'Couldn’t complete the tasks.');
      },
    );
  };

  const edit = (tasks: Array<Task>, patch: TaskPatch) => {
    Promise.all(tasks.map((task) => api.updateTask(task.id, patch)))
      .finally(() => queryClient.invalidateQueries())
      .catch((error: unknown) => {
        failed(error, 'Couldn’t change the task.');
      });
  };

  // Without the sub-tasks' own alarms: the web can't set reminders yet.
  const duplicate = (task: Task, subTasks: Array<Task>) => {
    const copyOf = (original: Task, parentTaskId: string | null) =>
      api.createTask({
        title: original.title,
        priority: original.priority,
        categoryId: original.categoryId,
        ...(original.notes === null || original.notes === '' ? {} : { notes: original.notes }),
        ...(original.doDate === null ? {} : { doDate: original.doDate }),
        ...(original.deadline === null ? {} : { deadline: original.deadline }),
        ...(parentTaskId === null ? {} : { parentTaskId }),
      });
    const copyWithAlarms = async (original: Task, parentTaskId: string | null) => {
      const copy = await copyOf(original, parentTaskId);
      await Promise.all(
        original.alarms.map((alarm) => api.createAlarm(copy.id, copyOfAlarm(alarm))),
      );
      return copy;
    };
    copyWithAlarms(task, task.parentTaskId)
      .then((copy) => Promise.all(subTasks.map((subTask) => copyWithAlarms(subTask, copy.id))))
      .then(
        () => queryClient.invalidateQueries(),
        (error: unknown) => {
          failed(error, 'Couldn’t duplicate the task.');
          return queryClient.invalidateQueries();
        },
      );
  };

  const remove = (tasks: Array<Task>) => {
    const ids = tasks.map((task) => task.id);
    for (const id of ids) {
      hide(id);
      deletesRef.current?.hold(id);
    }
    setNotice({
      message: ids.length === 1 ? 'Task deleted' : `${taskCount(ids.length)} deleted`,
      undo: () => {
        for (const id of ids) {
          if (deletesRef.current?.undo(id) === true) {
            show(id);
          }
        }
      },
    });
  };

  const reopen = (task: Task) => {
    api.reopenTask(task.id).then(
      () => queryClient.invalidateQueries(),
      (error: unknown) => {
        failed(error, 'Couldn’t reopen the task.');
      },
    );
  };

  const reschedule = (tasks: Array<Task>, date: TaskDate) => {
    const moveAll = (to: (task: Task) => TaskDate | null) =>
      Promise.all(tasks.map((task) => api.updateTask(task.id, { doDate: to(task) }))).finally(() =>
        queryClient.invalidateQueries(),
      );
    moveAll(() => date).then(
      () => {
        setNotice({
          message: `${taskCount(tasks.length)} rescheduled`,
          undo: () => {
            moveAll((task) => task.doDate).catch((error: unknown) => {
              failed(error, 'Couldn’t put the tasks back.');
            });
          },
        });
      },
      (error: unknown) => {
        failed(error, 'Couldn’t reschedule the tasks.');
      },
    );
  };

  const removeCategory = (category: Category) => {
    hide(category.id);
    categoryDeletesRef.current?.hold(category.id);
    setNotice({
      message: `${category.name} deleted`,
      undo: () => {
        if (categoryDeletesRef.current?.undo(category.id) === true) {
          show(category.id);
        }
      },
    });
  };

  const patchCategory = (category: Category, patch: CategoryPatch) =>
    api
      .updateCategory(category.id, patch)
      .finally(() => queryClient.invalidateQueries())
      .catch((error: unknown) => {
        failed(error, 'Couldn’t change the category.');
      });

  const archiveCategory = (category: Category, archived: boolean) => {
    void patchCategory(category, { archivedAt: archived ? now().toISOString() : null });
    setNotice({
      message: `${category.name} ${archived ? 'archived' : 'unarchived'}`,
      undo: () => {
        void patchCategory(category, { archivedAt: category.archivedAt });
      },
    });
  };

  const moveCategory = (category: Category, drop: CategoryDrop, categories: Array<Category>) => {
    void patchCategory(category, {
      parentId: drop.parentId,
      position: categoryPosition(category.id, drop, categories),
    });
  };

  const addAlarm = (task: Task, alarm: NewAlarm) => {
    api.createAlarm(task.id, alarm).then(
      () => queryClient.invalidateQueries(),
      (error: unknown) => {
        failed(error, 'Couldn’t add the reminder.');
      },
    );
  };

  const removeAlarm = (alarm: Alarm) => {
    api.deleteAlarm(alarm.id).then(
      () => queryClient.invalidateQueries(),
      (error: unknown) => {
        failed(error, 'Couldn’t delete the reminder.');
      },
    );
    setNotice({
      message: 'Reminder deleted',
      undo: () => {
        api.createAlarm(alarm.taskId, copyOfAlarm(alarm)).then(
          () => queryClient.invalidateQueries(),
          (error: unknown) => {
            failed(error, 'Couldn’t put the reminder back.');
          },
        );
      },
    });
  };

  const value: Edits = {
    addAlarm,
    removeAlarm,
    removeCategory,
    archiveCategory,
    moveCategory,
    isHidden: (id) => hidden.has(id),
    complete,
    completeAll,
    edit,
    duplicate,
    remove,
    reschedule,
    reopen,
    failed,
    notice,
    dismiss: () => {
      setNotice(undefined);
    },
  };
  return <EditsContext value={value}>{children}</EditsContext>;
};
