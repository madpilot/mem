import { SCOPE_DESCRIPTIONS } from './scopes.js';
import type { Scope } from './scopes.js';

/** Served at `/assets/auth.css`. The CSP blocks inline styles, so the pages link to it. */
export const AUTH_CSS = `
:root { color-scheme: light dark; --accent: #3f8a84; --card: #fff; --field: #f0f0f0;
  --muted: #6b6b6b; }
body { font: 16px/1.5 system-ui, sans-serif; margin: 0; min-height: 100vh; color: #1c1c1e;
  background: linear-gradient(#4a968f, #3f8a84, #2f6f6a) fixed; }
.brand { margin: 3rem 0 0; text-align: center; color: #fff;
  font: 700 2.75rem/1 ui-rounded, system-ui, sans-serif; }
main { max-width: 22rem; margin: 2rem auto 3rem; padding: 1.5rem; background: var(--card);
  border-radius: 1.5rem; box-shadow: 0 0.75rem 1.5rem rgb(0 0 0 / 0.18); }
h1 { font-size: 1.5rem; margin: 0 0 1rem; }
label { display: block; margin: 1rem 0 0.4rem; font-size: 0.875rem; font-weight: 600;
  color: var(--muted); }
input[type=text], input[type=password] { width: 100%; box-sizing: border-box;
  padding: 0.75rem 0.875rem; font-size: 1rem; color: inherit; background: var(--field);
  border: 2px solid transparent; border-radius: 0.75rem; }
input[type=text]:focus, input[type=password]:focus { outline: none; border-color: var(--accent); }
button { margin-top: 1.25rem; width: 100%; padding: 0.75rem; font-size: 1rem; font-weight: 600;
  border: 0; border-radius: 0.75rem; background: var(--accent); color: #fff; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
button.secondary { background: none; color: var(--muted); }
a { color: var(--accent); }
.error { color: #d70015; }
.warning { padding: 0.75rem; border-radius: 0.75rem; background: #fef3c7; color: #78350f; }
.divider { margin: 1.5rem 0 0; text-align: center; color: var(--muted); }
code { font-size: 1.5rem; letter-spacing: 0.1em; }
/* The apps' sign-in screen uses the icon's dark background in dark mode, as pure black would
   look like a hole in the teal. */
@media (prefers-color-scheme: dark) {
  :root { --card: #1c1c1e; --field: #2c2c2e; --muted: #98989f; }
  body { color: #f2f2f7; background: linear-gradient(#1a3b3c, #10282a) fixed; }
  .error { color: #ff6961; }
  .warning { background: #3d2e0f; color: #fde68a; }
}
`;

/** Escapes text for HTML element content and double-quoted attributes. */
export const escapeHtml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const page = (title: string, body: string): string => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · mem</title>
<link rel="stylesheet" href="/assets/auth.css">
</head>
<body>
<p class="brand" aria-hidden="true">mem</p>
<main>
${body}
</main>
</body>
</html>`;

const errorLine = (message: string | undefined): string =>
  message === undefined ? '' : `<p class="error" role="alert">${escapeHtml(message)}</p>`;

/** A passkey added recently enough that the owner is told about it. */
export type RecentPasskey = {
  name: string;
  createdAt: Date;
};

// In UTC: the server doesn't know the reader's time zone, and a day either way doesn't matter here.
const ADDED_ON = new Intl.DateTimeFormat('en-AU', { dateStyle: 'long', timeZone: 'UTC' });

// Adding a passkey turns one stolen password sign-in into lasting access, so the owner sees each
// new one on the sign-in screens for a while, in case they didn't add it.
const recentPasskeyNotices = (passkeys: Array<RecentPasskey>): string =>
  passkeys
    .map(
      (passkey) =>
        `<p class="warning">A passkey named <strong>${escapeHtml(passkey.name)}</strong> was added on ${ADDED_ON.format(passkey.createdAt)}. If you didn’t add it, remove it with the server’s passkeys command.</p>`,
    )
    .join('\n');

export type LoginPageOptions = {
  uid: string;
  clientName: string;
  error?: string;
  recentPasskeys?: Array<RecentPasskey>;
};

export const loginPage = ({
  uid,
  clientName,
  error,
  recentPasskeys = [],
}: LoginPageOptions): string =>
  page(
    'Sign in',
    `<h1>Sign in to mem</h1>
${recentPasskeyNotices(recentPasskeys)}
<p>${escapeHtml(clientName)} wants to sign in.</p>
${errorLine(error)}
<p class="error" role="alert" id="passkey-error" hidden></p>
<button type="button" id="passkey-sign-in" data-uid="${escapeHtml(uid)}">Sign in with a passkey</button>
<p class="divider">or use your password</p>
<form method="post" action="/interaction/${escapeHtml(uid)}/login">
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
<label for="code">Authenticator code or recovery code</label>
<input id="code" name="code" type="text" autocomplete="one-time-code" required>
<button type="submit">Sign in</button>
</form>
<form method="post" action="/interaction/${escapeHtml(uid)}/abort">
<button type="submit" class="secondary">Cancel</button>
</form>
<script src="/assets/passkeys.js" defer></script>`,
  );

export type PasskeyEnrolmentPageOptions = {
  uid: string;
  /** The `PublicKeyCredentialCreationOptionsJSON` to pass to the browser. */
  options: unknown;
};

/** Offered after a password sign-in while the account has no passkey. */
export const passkeyEnrolmentPage = ({ uid, options }: PasskeyEnrolmentPageOptions): string =>
  page(
    'Add a passkey',
    `<h1>Add a passkey?</h1>
<p>Next time, sign in with your fingerprint, face or device PIN instead of your password and code.</p>
<p class="error" role="alert" id="passkey-error" hidden></p>
<label for="passkey-name">Name this passkey</label>
<input id="passkey-name" type="text" maxlength="64" placeholder="My laptop">
<button type="button" id="passkey-register" data-uid="${escapeHtml(uid)}" data-options="${escapeHtml(JSON.stringify(options))}">Add passkey</button>
<form method="post" action="/interaction/${escapeHtml(uid)}/passkey/skip">
<button type="submit" class="secondary">Not now</button>
</form>
<script src="/assets/passkeys.js" defer></script>`,
  );

export type ConsentPageOptions = {
  uid: string;
  clientName: string;
  scopes: Array<Scope>;
  /** Set for an app that registered itself: the host it will send the browser to. */
  redirectHost?: string | undefined;
  recentPasskeys?: Array<RecentPasskey>;
};

const thirdPartyWarning = (redirectHost: string | undefined): string =>
  redirectHost === undefined
    ? ''
    : `<p class="warning">mem didn’t make this app. If you allow access, you’ll be sent to <strong>${escapeHtml(redirectHost)}</strong>. Only allow it if you started this sign-in and you trust that site.</p>`;

export const consentPage = ({
  uid,
  clientName,
  scopes,
  redirectHost,
  recentPasskeys = [],
}: ConsentPageOptions): string =>
  page(
    'Allow access',
    `<h1>Allow access?</h1>
${recentPasskeyNotices(recentPasskeys)}
${thirdPartyWarning(redirectHost)}
<p><strong>${escapeHtml(clientName)}</strong> is asking to:</p>
<ul>
${scopes.map((scope) => `<li>${escapeHtml(SCOPE_DESCRIPTIONS[scope])}</li>`).join('\n')}
</ul>
<form method="post" action="/interaction/${escapeHtml(uid)}/confirm">
<button type="submit">Allow</button>
</form>
<form method="post" action="/interaction/${escapeHtml(uid)}/abort">
<button type="submit" class="secondary">Deny</button>
</form>`,
  );

export const errorPage = (message: string): string =>
  page('Something went wrong', `<h1>Something went wrong</h1>\n${errorLine(message)}`);

// oidc-provider's device forms carry an inline onfocus handler, which the CSP would block and
// report. Removing it changes nothing a person can see.
const withoutInlineHandlers = (form: string): string => form.replace(/\son\w+="[^"]*"/g, '');

export const deviceCodePage = (form: string, error?: string): string =>
  page(
    'Connect a device',
    `<h1>Connect a device</h1>
<p>Enter the code shown on your device.</p>
${errorLine(error)}
${withoutInlineHandlers(form)}
<button type="submit" form="op.deviceInputForm">Continue</button>`,
  );

export const deviceConfirmPage = (form: string, clientName: string, userCode: string): string =>
  page(
    'Confirm device',
    `<h1>Confirm device</h1>
<p>Check that <strong>${escapeHtml(clientName)}</strong> shows this code:</p>
<p><code>${escapeHtml(userCode)}</code></p>
${withoutInlineHandlers(form)}
<button type="submit" form="op.deviceConfirmForm">Continue</button>
<button type="submit" form="op.deviceConfirmForm" name="abort" value="yes" class="secondary">Cancel</button>`,
  );

export const deviceSuccessPage = (clientName: string): string =>
  page(
    'Device connected',
    `<h1>Device connected</h1>\n<p>${escapeHtml(clientName)} is signed in. You can close this page.</p>`,
  );
