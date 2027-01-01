import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { createBrowserRouter, createMemoryRouter, Navigate, RouterProvider } from 'react-router';
import type { RouteObject } from 'react-router';
import { SignedOutError } from './api.js';
import { Layout } from './components/Layout.js';
import { DependenciesContext } from './dependencies.js';
import { EditsProvider } from './edits.js';
import type { Dependencies } from './dependencies.js';
import { CategoryView } from './views/CategoryView.js';
import { InboxView } from './views/InboxView.js';
import { SettingsView } from './views/SettingsView.js';
import { SearchView } from './views/SearchView.js';
import { TodayView } from './views/TodayView.js';
import { UpcomingView } from './views/UpcomingView.js';

const routes: Array<RouteObject> = [
  {
    element: <Layout />,
    children: [
      { index: true, element: <Navigate to="/today" replace /> },
      { path: 'today', element: <TodayView /> },
      { path: 'inbox', element: <InboxView /> },
      { path: 'upcoming', element: <UpcomingView /> },
      { path: 'categories/:id', element: <CategoryView /> },
      { path: 'search', element: <SearchView /> },
      { path: 'settings', element: <SettingsView /> },
    ],
  },
];

export type AppProps = {
  dependencies: Dependencies;
  /** Starts at this path in memory, for tests. The browser's own URL otherwise. */
  initialPath?: string;
};

export const App = ({ dependencies, initialPath }: AppProps) => {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({
          onError: (error) => {
            if (error instanceof SignedOutError) {
              dependencies.signIn();
            }
          },
        }),
        defaultOptions: {
          queries: {
            // Signing in again is the only fix for a 401, so retrying would only delay it.
            retry: (failures, error) => !(error instanceof SignedOutError) && failures < 2,
          },
        },
      }),
  );
  const [router] = useState(() =>
    initialPath === undefined
      ? createBrowserRouter(routes)
      : createMemoryRouter(routes, { initialEntries: [initialPath] }),
  );

  return (
    <DependenciesContext value={dependencies}>
      <QueryClientProvider client={queryClient}>
        <EditsProvider>
          <RouterProvider router={router} />
        </EditsProvider>
      </QueryClientProvider>
    </DependenciesContext>
  );
};
