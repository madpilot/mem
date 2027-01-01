import type { Task } from '../api.js';
import { useEdits } from '../edits.js';
import { nest } from '../lists.js';
import { TaskRow } from './TaskRow.js';
import styles from './TaskList.module.css';

export type TaskListProps = {
  tasks: Array<Task>;
  hidesDoDate?: boolean;
  showsCategory?: boolean;
};

/** Tasks with their sub-tasks beneath them, the same in every list. */
export const TaskList = ({ tasks, hidesDoDate = false, showsCategory = false }: TaskListProps) => {
  const { isHidden } = useEdits();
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
          subTaskCount={subTasks.length}
        />,
        ...subTasks.map((subTask) => (
          <TaskRow key={subTask.id} task={subTask} nested hidesDoDate={hidesDoDate} />
        )),
      ])}
    </ul>
  );
};
