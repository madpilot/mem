/**
 * Served at `/assets/passkeys.js`. The CSP allows scripts only from mem's own origin, so the sign-in
 * and enrolment pages load this rather than carrying inline script.
 *
 * It's plain JavaScript in a string so there's no browser build step. It relies on the WebAuthn
 * JSON helpers (`parseCreationOptionsFromJSON`, `toJSON`), and hides the passkey buttons in browsers
 * without them; the password form still works there.
 */
export const PASSKEYS_JS = `'use strict';
(() => {
  const error = document.getElementById('passkey-error');
  const showError = (message) => {
    error.textContent = message;
    error.hidden = false;
  };

  const supported =
    typeof PublicKeyCredential === 'function' &&
    typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function';

  const post = async (url, body) => {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || 'Something went wrong. Try again.');
    }
    return data;
  };

  const explain = (cause) => {
    if (cause && cause.name === 'NotAllowedError') {
      showError('The passkey request was cancelled or timed out.');
    } else {
      showError(cause && cause.message ? cause.message : 'Something went wrong. Try again.');
    }
  };

  const signIn = document.getElementById('passkey-sign-in');
  if (signIn) {
    if (!supported) {
      signIn.hidden = true;
      document.querySelector('.divider').hidden = true;
    }
    signIn.addEventListener('click', async () => {
      const base = '/interaction/' + encodeURIComponent(signIn.dataset.uid) + '/passkey';
      try {
        const options = await post(base + '/options', {});
        const credential = await navigator.credentials.get({
          publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
        });
        const { redirectTo } = await post(base + '/verify', credential.toJSON());
        window.location.assign(redirectTo);
      } catch (cause) {
        explain(cause);
      }
    });
  }

  const register = document.getElementById('passkey-register');
  if (register) {
    if (!supported) {
      register.hidden = true;
      showError('This browser can\\'t create passkeys. You can add one later from another browser.');
    }
    register.addEventListener('click', async () => {
      const base = '/interaction/' + encodeURIComponent(register.dataset.uid) + '/passkey';
      try {
        const credential = await navigator.credentials.create({
          publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(
            JSON.parse(register.dataset.options),
          ),
        });
        const name = document.getElementById('passkey-name').value;
        const { redirectTo } = await post(base + '/register', {
          name,
          credential: credential.toJSON(),
        });
        window.location.assign(redirectTo);
      } catch (cause) {
        explain(cause);
      }
    });
  }
})();
`;
