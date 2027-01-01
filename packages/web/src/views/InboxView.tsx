import { TaskList } from '../components/TaskList.js';
import { inboxOf, tasksIn } from '../lists.js';
import { useCategories, useOpenTasks } from '../queries.js';
import { ListView } from './ListView.js';

export const InboxView = () => {
  const inbox = inboxOf(useCategories().data ?? []);
  const { data, isLoading } = useOpenTasks();
  const tasks = inbox === undefined ? [] : tasksIn(data ?? [], inbox.id);

  return (
    <ListView
      title="Inbox"
      count={tasks.length}
      empty={{ title: 'Inbox zero', detail: 'Tasks added without a category land here.' }}
      isLoading={isLoading}
      isEmpty={tasks.length === 0}
      add={{}}
    >
      <TaskList tasks={tasks} showsNotes />
    </ListView>
  );
};
