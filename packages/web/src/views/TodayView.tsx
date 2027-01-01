import { useState } from 'react';
import { SchedulePicker } from '../components/SchedulePicker.js';
import { Section } from '../components/Section.js';
import sectionStyles from '../components/Section.module.css';
import { TaskList } from '../components/TaskList.js';
import { dayHeader } from '../dates.js';
import { useDependencies } from '../dependencies.js';
import { useEdits } from '../edits.js';
import { todaySections } from '../lists.js';
import { useToday, useTodayDate } from '../queries.js';
import { ListView } from './ListView.js';

export const TodayView = () => {
  const { timeZone, locale } = useDependencies();
  const { reschedule } = useEdits();
  const { data, isLoading } = useToday();
  const today = useTodayDate();
  const [rescheduling, setRescheduling] = useState(false);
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
            <Section
              title="Overdue"
              action={
                <button
                  type="button"
                  className={sectionStyles.action}
                  onClick={() => {
                    setRescheduling(true);
                  }}
                >
                  Reschedule
                </button>
              }
            >
              <TaskList tasks={sections.overdue} showsCategory />
            </Section>
          )}
          {sections.due.length > 0 && (
            <Section title={dayHeader(data.date, data.date, locale)}>
              <TaskList tasks={sections.due} showsCategory hidesDoDate />
            </Section>
          )}
          {rescheduling && (
            <SchedulePicker
              title="Do Date"
              // No current date to show: the overdue tasks each have their own.
              value={null}
              onPick={(date) => {
                if (date !== null) {
                  reschedule(sections.overdue, date);
                }
              }}
              close={() => {
                setRescheduling(false);
              }}
            />
          )}
        </>
      )}
    </ListView>
  );
};
