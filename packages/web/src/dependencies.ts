import { createContext, useContext } from 'react';
import type { MemApi } from './api.js';
import type { OpenSocket } from './live.js';

export type Coordinates = {
  latitude: number;
  longitude: number;
};

/** What the app needs from outside itself, so tests can hand it fakes. */
export type Dependencies = {
  api: MemApi;
  openSocket: OpenSocket;
  streamUrl: string;
  /** Sends the browser to sign in, coming back to where it was. */
  signIn: () => void;
  timeZone: string;
  /** The locale dates are written in. Undefined means the browser's own. */
  locale: string | undefined;
  now: () => Date;
  /** How long Undo is offered, and a delete held back. */
  undoWindowMs: number;
  /** Where the browser is, or undefined when it can't or won't say. */
  locate: () => Promise<Coordinates | undefined>;
};

export const DependenciesContext = createContext<Dependencies | undefined>(undefined);

export const useDependencies = (): Dependencies => {
  const dependencies = useContext(DependenciesContext);
  if (dependencies === undefined) {
    throw new Error('useDependencies needs a DependenciesContext above it.');
  }
  return dependencies;
};
