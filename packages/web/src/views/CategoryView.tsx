import { useParams } from 'react-router';
import { TaskList } from '../components/TaskList.js';
import { tasksIn } from '../lists.js';
import { useCategoryNames, useOpenTasks } from '../queries.js';
import { ListView } from './ListView.js';

export const CategoryView = () => {
  const { id = '' } = useParams();
  const name = useCategoryNames().get(id) ?? 'Category';
  const { data, isLoading } = useOpenTasks();
  const tasks = tasksIn(data ?? [], id);

  return (
    <ListView
      title={name}
      count={tasks.length}
      empty={{ title: 'No open tasks' }}
      isLoading={isLoading}
      isEmpty={tasks.length === 0}
      add={{ categoryId: id }}
    >
      <TaskList tasks={tasks} showsNotes />
    </ListView>
  );
};
