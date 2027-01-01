import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { SignedOutError } from './api.js';
import type { Task, TaskDate } from './api.js';
import { DeferredDeletes } from './deferred-deletes.js';
import { useDependencies } from './dependencies.js';
import { taskCount } from './lists.js';

/** A line at the foot of the window, with Undo when the change can be taken back. */
export type Notice = {
  message: string;
  undo?: () => void;
};

/** Completing, deleting and rescheduling, which offer Undo. */
export type Edits = {
  /** True while a task is being completed or deleted, so the lists leave it out. */
  isHidden: (id: string) => boolean;
  complete: (task: Task) => void;
  remove: (task: Task) => void;
  /** Moves each task's do date to `date`, as Today's Reschedule does with the overdue ones. */
  reschedule: (tasks: Array<Task>, date: TaskDate) => void;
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
  const { api, signIn, undoWindowMs } = useDependencies();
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

  useEffect(() => {
    const flush = () => {
      deletesRef.current?.flush();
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

  const complete = (task: Task) => {
    hide(task.id);
    api.completeTask(task.id).then(
      async () => {
        await refreshThenShow(task.id);
        setNotice({
          message: 'Task completed',
          undo: () => {
            api.reopenTask(task.id).then(
              () => queryClient.invalidateQueries(),
              (error: unknown) => {
                failed(error, 'Couldn’t reopen the task.');
              },
            );
          },
        });
      },
      (error: unknown) => {
        show(task.id);
        failed(error, 'Couldn’t complete the task.');
      },
    );
  };

  const remove = (task: Task) => {
    hide(task.id);
    deletesRef.current?.hold(task.id);
    setNotice({
      message: 'Task deleted',
      undo: () => {
        if (deletesRef.current?.undo(task.id) === true) {
          show(task.id);
        }
      },
    });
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

  const value: Edits = {
    isHidden: (id) => hidden.has(id),
    complete,
    remove,
    reschedule,
    failed,
    notice,
    dismiss: () => {
      setNotice(undefined);
    },
  };
  return <EditsContext value={value}>{children}</EditsContext>;
};
