import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Vitest runs without globals, so Testing Library can't register its own cleanup.
afterEach(() => {
  cleanup();
  // Collapsed lists and the theme are kept in the browser, so one test's choices would leak.
  localStorage.clear();
});
