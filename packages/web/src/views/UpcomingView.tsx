import { Section } from '../components/Section.js';
import { TaskList } from '../components/TaskList.js';
import { dayHeader } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import { upcomingDays } from '../lists.js';
import { useOpenTasks, useTodayDate } from '../queries.js';
import { ListView } from './ListView.js';

export const UpcomingView = () => {
  const { timeZone, locale } = useDependencies();
  const today = useTodayDate();
  const { data, isLoading } = useOpenTasks();
  const days = upcomingDays(data ?? [], today, timeZone);

  return (
    <ListView
      title="Upcoming"
      empty={{ title: 'Nothing coming up' }}
      isLoading={isLoading}
      isEmpty={days.length === 0}
    >
      {days.map(({ day, tasks }) => (
        <Section key={day} title={dayHeader(day, today, locale)}>
          <TaskList tasks={tasks} showsCategory hidesDoDate />
        </Section>
      ))}
    </ListView>
  );
};
