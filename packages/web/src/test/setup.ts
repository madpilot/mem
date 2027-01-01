import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// jsdom doesn't lay anything out, so it has nothing to scroll to.
Element.prototype.scrollIntoView = () => undefined;

// Vitest runs without globals, so Testing Library can't register its own cleanup.
afterEach(() => {
  cleanup();
  // Collapsed lists and the theme are kept in the browser, so one test's choices would leak.
  localStorage.clear();
});
