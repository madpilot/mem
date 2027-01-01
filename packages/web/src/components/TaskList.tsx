import { useState } from 'react';
import type { DragEvent } from 'react';
import type { Task } from '../api.js';
import { useEdits } from '../edits.js';
import { nest } from '../lists.js';
import { useOpenTasks } from '../queries.js';
import { gapAt, positionFor, taskDrop } from '../reorder.js';
import type { TaskDrop } from '../reorder.js';
import { useStoredSet } from '../stored.js';
import { DropLine, TaskRow } from './TaskRow.js';
import styles from './TaskList.module.css';

export type TaskListProps = {
  tasks: Array<Task>;
  hidesDoDate?: boolean;
  showsCategory?: boolean;
  showsNotes?: boolean;
};

type Dropping = {
  gap: number;
  drop: TaskDrop;
};

/** Tasks with their sub-tasks beneath them, the same in every list. */
export const TaskList = ({
  tasks,
  hidesDoDate = false,
  showsCategory = false,
  showsNotes = false,
}: TaskListProps) => {
  const { isHidden, edit } = useEdits();
  const [collapsed, toggle] = useStoredSet('collapsedTasks');
  const [dragging, setDragging] = useState<Task | undefined>();
  const [dropping, setDropping] = useState<Dropping | undefined>();
  const openTasks = useOpenTasks().data ?? [];
  const titles = new Map(openTasks.map((task) => [task.id, task.title]));
  const openSubTasks = new Map<string, Array<Task>>();
  for (const task of openTasks) {
    if (task.parentTaskId !== null && !isHidden(task.id)) {
      openSubTasks.set(task.parentTaskId, [...(openSubTasks.get(task.parentTaskId) ?? []), task]);
    }
  }
  const shown = tasks.filter(
    (task) => !isHidden(task.id) && (task.parentTaskId === null || !isHidden(task.parentTaskId)),
  );
  const rows = nest(shown).flatMap(({ task, subTasks }) => [
    { task, nested: false, subTasks },
    ...(collapsed.has(task.id) ? [] : subTasks).map((subTask) => ({
      task: subTask,
      nested: true,
      subTasks: [],
    })),
  ]);
  // The gaps count rows as shown without the dragged one, as the drop will leave them.
  const others = rows.filter(({ task }) => task.id !== dragging?.id);

  const endDrag = () => {
    setDragging(undefined);
    setDropping(undefined);
  };

  const onDragOver = (event: DragEvent<HTMLUListElement>) => {
    if (dragging === undefined) {
      return;
    }
    const middles = [...event.currentTarget.querySelectorAll<HTMLElement>('li[data-task-id]')]
      .filter((row) => row.dataset.taskId !== dragging.id)
      .map((row) => {
        const { top, height } = row.getBoundingClientRect();
        return top + height / 2;
      });
    const gap = gapAt(middles, event.clientY);
    const drop = taskDrop(
      dragging,
      gap,
      others.map(({ task }) => task),
    );
    if (drop === undefined) {
      setDropping(undefined);
      return;
    }
    // Allowing the drop is what tells the browser this is somewhere it can land.
    event.preventDefault();
    setDropping({ gap, drop });
  };

  const onDrop = (event: DragEvent<HTMLUListElement>) => {
    event.preventDefault();
    if (dragging !== undefined && dropping !== undefined) {
      const position = positionFor(dragging, dropping.drop, openTasks);
      if (position !== undefined) {
        edit([dragging], { position });
      }
    }
    endDrag();
  };

  const lineFor = (task: Task): DropLine | undefined => {
    if (dropping === undefined) {
      return undefined;
    }
    const index = others.findIndex((row) => row.task.id === task.id);
    if (index === dropping.gap) {
      return DropLine.Above;
    }
    return index === others.length - 1 && dropping.gap === others.length
      ? DropLine.Below
      : undefined;
  };

  return (
    <ul className={styles.list} onDragOver={onDragOver} onDrop={onDrop}>
      {rows.map(({ task, nested, subTasks }) => (
        <TaskRow
          key={task.id}
          task={task}
          nested={nested}
          hidesDoDate={hidesDoDate}
          showsCategory={showsCategory && !nested}
          showsNotes={showsNotes}
          subTasks={nested ? [] : (openSubTasks.get(task.id) ?? [])}
          parentTitle={
            nested || task.parentTaskId === null ? undefined : titles.get(task.parentTaskId)
          }
          collapse={
            nested || subTasks.length === 0
              ? undefined
              : {
                  collapsed: collapsed.has(task.id),
                  toggle: () => {
                    toggle(task.id);
                  },
                }
          }
          drag={{
            isDragging: dragging?.id === task.id,
            line: lineFor(task),
            start: () => {
              setDragging(task);
            },
            end: endDrag,
          }}
        />
      ))}
    </ul>
  );
};
