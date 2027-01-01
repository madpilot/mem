import { useSearchParams } from 'react-router';
import { TaskList } from '../components/TaskList.js';
import { searchTasks } from '../lists.js';
import { useCategories, useOpenTasks } from '../queries.js';
import { ListView } from './ListView.js';

/** Open tasks whose title or notes hold what's typed in the sidebar's search field. */
export const SearchView = () => {
  const [searchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const categories = useCategories().data ?? [];
  const { data, isLoading } = useOpenTasks();
  const tasks = searchTasks(data ?? [], categories, query);

  return (
    <ListView
      title="Search"
      count={tasks.length}
      empty={
        query.trim() === ''
          ? { title: 'Search', detail: 'Type in the search field to find tasks and notes.' }
          : { title: 'No results', detail: `No open tasks match “${query.trim()}”.` }
      }
      isLoading={isLoading}
      isEmpty={tasks.length === 0}
    >
      <TaskList tasks={tasks} showsCategory showsNotes />
    </ListView>
  );
};
