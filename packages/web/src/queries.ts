import { useQuery } from '@tanstack/react-query';
import { useDependencies } from './dependencies.js';
import { localDateOf } from './dates.js';

export const useCategories = () => {
  const { api } = useDependencies();
  return useQuery({ queryKey: ['categories'], queryFn: () => api.categories() });
};

export const useToday = () => {
  const { api, timeZone } = useDependencies();
  return useQuery({ queryKey: ['today', timeZone], queryFn: () => api.today(timeZone) });
};

export const useOpenTasks = () => {
  const { api } = useDependencies();
  return useQuery({ queryKey: ['tasks', 'open'], queryFn: () => api.openTasks() });
};

/** Today's date where the browser is, `YYYY-MM-DD`. */
export const useTodayDate = (): string => {
  const { now, timeZone } = useDependencies();
  return localDateOf(now(), timeZone);
};

/** Each category's name by ID, for the rows to show. */
export const useCategoryNames = (): Map<string, string> => {
  const categories = useCategories().data ?? [];
  return new Map(categories.map((category) => [category.id, category.name]));
};

export const usePlaces = () => {
  const { api } = useDependencies();
  return useQuery({ queryKey: ['places'], queryFn: () => api.places() });
};
