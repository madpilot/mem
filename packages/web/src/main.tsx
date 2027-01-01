import { createSessionClient } from '@mem/client-ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { UNDO_WINDOW_MS } from './deferred-deletes.js';
import { HttpMemApi } from './api.js';
import { App } from './App.js';
import type { Coordinates } from './dependencies.js';
import { applyAppearance, storedAppearance } from './appearance.js';
import './styles/global.css';

applyAppearance(storedAppearance());

const root = document.getElementById('root');
if (root === null) {
  throw new Error('index.html has no #root element.');
}

const locate = () =>
  new Promise<Coordinates | undefined>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        resolve({ latitude: coords.latitude, longitude: coords.longitude });
      },
      () => {
        resolve(undefined);
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  });

const origin = window.location.origin;
const streamUrl = `${origin.replace(/^http/, 'ws')}/v1/changes/stream`;

createRoot(root).render(
  <StrictMode>
    <App
      dependencies={{
        api: new HttpMemApi(createSessionClient({ baseUrl: origin })),
        openSocket: (url) => new WebSocket(url),
        streamUrl,
        signIn: () => {
          const here = `${window.location.pathname}${window.location.search}`;
          window.location.assign(`/auth/web/login?returnTo=${encodeURIComponent(here)}`);
        },
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        locale: undefined,
        now: () => new Date(),
        undoWindowMs: UNDO_WINDOW_MS,
        locate,
      }}
    />
  </StrictMode>,
);
