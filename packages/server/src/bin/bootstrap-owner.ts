import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { bootstrapOwner } from '../auth/owner.js';
import { generateTotpSecret, matchingStep, totpFor } from '../auth/totp.js';
import { loadServerConfig } from '../config.js';
import { createDatabase } from '../db/connect.js';

// Creates the one mem account. Run it inside the server container, connected as the runtime role:
//   docker compose exec server node dist/bin/bootstrap-owner.js

let muted = false;
const output = new Writable({
  write(chunk: Buffer, _encoding, callback) {
    if (!muted) {
      process.stdout.write(chunk);
    }
    callback();
  },
});
const prompts = createInterface({ input: process.stdin, output, terminal: true });

const ask = (question: string) => prompts.question(question);
const askHidden = async (question: string): Promise<string> => {
  process.stdout.write(question);
  muted = true;
  const answer = await prompts.question('');
  muted = false;
  process.stdout.write('\n');
  return answer;
};

const config = loadServerConfig(process.env, (path) => readFileSync(path, 'utf8').trim());
const db = createDatabase(config.database);

try {
  const displayName = await ask('Your name: ');
  const password = await askHidden('Password (at least 12 characters): ');
  if ((await askHidden('Password again: ')) !== password) {
    throw new Error('The passwords do not match');
  }

  const totpSecret = generateTotpSecret();
  const totp = totpFor(totpSecret, displayName);
  console.log('\nAdd this to your authenticator app:\n');
  console.log(`  ${totp.toString()}\n`);
  console.log(`Or enter the secret by hand: ${totpSecret}\n`);
  const code = await ask('Enter the 6-digit code it shows: ');
  const confirmedStep = matchingStep(totp, code.trim(), new Date());
  if (confirmedStep === undefined) {
    throw new Error('That code does not match. Nothing was created; run this again.');
  }

  const { recoveryCodes } = await bootstrapOwner(db, config.totpKey, {
    displayName,
    password,
    totpSecret,
    confirmedStep,
  });

  console.log('\nYour account is ready. These recovery codes each work once, in place of an');
  console.log('authenticator code. Store them somewhere safe; they will not be shown again.\n');
  for (const recoveryCode of recoveryCodes) {
    console.log(`  ${recoveryCode}`);
  }
} finally {
  prompts.close();
  await db.destroy();
}
