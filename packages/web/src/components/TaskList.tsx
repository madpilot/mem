import type { Task } from '../api.js';
import { useEdits } from '../edits.js';
import { nest } from '../lists.js';
import { useOpenTasks } from '../queries.js';
import { useStoredSet } from '../stored.js';
import { TaskRow } from './TaskRow.js';
import styles from './TaskList.module.css';

export type TaskListProps = {
  tasks: Array<Task>;
  hidesDoDate?: boolean;
  showsCategory?: boolean;
  showsNotes?: boolean;
};

/** Tasks with their sub-tasks beneath them, the same in every list. */
export const TaskList = ({
  tasks,
  hidesDoDate = false,
  showsCategory = false,
  showsNotes = false,
}: TaskListProps) => {
  const { isHidden } = useEdits();
  const [collapsed, toggle] = useStoredSet('collapsedTasks');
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

  return (
    <ul className={styles.list}>
      {nest(shown).map(({ task, subTasks }) => [
        <TaskRow
          key={task.id}
          task={task}
          hidesDoDate={hidesDoDate}
          showsCategory={showsCategory}
          showsNotes={showsNotes}
          subTasks={openSubTasks.get(task.id) ?? []}
          parentTitle={task.parentTaskId === null ? undefined : titles.get(task.parentTaskId)}
          collapse={
            subTasks.length === 0
              ? undefined
              : {
                  collapsed: collapsed.has(task.id),
                  toggle: () => {
                    toggle(task.id);
                  },
                }
          }
        />,
        ...(collapsed.has(task.id) ? [] : subTasks).map((subTask) => (
          <TaskRow
            key={subTask.id}
            task={subTask}
            nested
            hidesDoDate={hidesDoDate}
            showsNotes={showsNotes}
          />
        )),
      ])}
    </ul>
  );
};
