import { useEffect, useState } from 'react';
import { AddTaskRow } from '../components/AddTask.js';
import { Section } from '../components/Section.js';
import { TaskList } from '../components/TaskList.js';
import { WeekStrip } from '../components/WeekStrip.js';
import { dayHeader, daysBetween } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import { upcomingDays } from '../lists.js';
import { useOpenTasks, useTodayDate } from '../queries.js';
import { ListView } from './ListView.js';

/** Days listed even when nothing is planned, so there's always somewhere to add to. */
const MINIMUM_DAYS = 60;

const anchorOf = (day: string) => `day-${day}`;

/** Every day from today, with a week strip to jump between them. */
export const UpcomingView = () => {
  const { timeZone, locale } = useDependencies();
  const today = useTodayDate();
  const { data, isLoading } = useOpenTasks();
  const [selected, setSelected] = useState(today);
  const [scrollTo, setScrollTo] = useState<string | undefined>();
  // A day picked past the usual run is listed too, so there's somewhere to go to.
  const count = Math.max(MINIMUM_DAYS, daysBetween(today, selected) + 1);
  const days = upcomingDays(data ?? [], today, timeZone, count);
  // After the render that lists the day, which may be the one that adds it.
  useEffect(() => {
    if (scrollTo !== undefined) {
      document.getElementById(anchorOf(scrollTo))?.scrollIntoView({ block: 'start' });
      setScrollTo(undefined);
    }
  }, [scrollTo]);
  const busy = new Set(days.filter(({ tasks }) => tasks.length > 0).map(({ day }) => day));

  return (
    <ListView
      title="Upcoming"
      empty={{ title: 'Nothing coming up' }}
      isLoading={isLoading}
      isEmpty={false}
    >
      <WeekStrip
        selected={selected}
        today={today}
        busy={busy}
        onSelect={(day) => {
          setSelected(day);
          setScrollTo(day);
        }}
      />
      {days.map(({ day, tasks }) => (
        <Section
          key={day}
          id={anchorOf(day)}
          title={dayHeader(day, today, locale)}
          isMuted={tasks.length === 0}
        >
          <TaskList tasks={tasks} showsCategory hidesDoDate />
          <AddTaskRow preset={{ doDate: { kind: 'floatingDate', date: day } }} />
        </Section>
      ))}
    </ListView>
  );
};
