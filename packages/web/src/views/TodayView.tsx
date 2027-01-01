import { Section } from '../components/Section.js';
import { TaskList } from '../components/TaskList.js';
import { dayHeader } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import { todaySections } from '../lists.js';
import { useToday, useTodayDate } from '../queries.js';
import { ListView } from './ListView.js';

export const TodayView = () => {
  const { timeZone, locale } = useDependencies();
  const { data, isLoading } = useToday();
  const today = useTodayDate();
  const sections = data === undefined ? undefined : todaySections(data, timeZone);

  return (
    <ListView
      title="Today"
      count={data?.tasks.length}
      empty={{
        title: 'Nothing for today',
        detail: 'Tasks due or scheduled for today show up here.',
      }}
      isLoading={isLoading}
      isEmpty={data?.tasks.length === 0}
      add={{ doDate: { kind: 'floatingDate', date: today } }}
    >
      {data !== undefined && sections !== undefined && (
        <>
          {sections.deadlines.length > 0 && (
            <Section title="Deadlines">
              <TaskList tasks={sections.deadlines} showsCategory />
            </Section>
          )}
          {sections.overdue.length > 0 && (
            <Section title="Overdue">
              <TaskList tasks={sections.overdue} showsCategory />
            </Section>
          )}
          {sections.due.length > 0 && (
            <Section title={dayHeader(data.date, data.date, locale)}>
              <TaskList tasks={sections.due} showsCategory hidesDoDate />
            </Section>
          )}
        </>
      )}
    </ListView>
  );
};
