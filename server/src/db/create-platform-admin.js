'use strict';
const readline = require('readline');
const S = require('../routes/schemas');
const { getSystemDb, runWithDatabase, initDatabase, closeDb } = require('./index');
const { describeConnectionError } = require('./connection');
const users = require('../services/users');

function promptPassword(label) {
  const input = process.stdin;
  const output = process.stdout;
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    throw new Error('Run this command in an interactive terminal to enter the password without displaying it.');
  }

  return new Promise((resolve, reject) => {
    let password = '';
    const cleanup = () => {
      input.removeListener('keypress', onKeypress);
      input.setRawMode(false);
      input.pause();
    };
    const onKeypress = (character, key = {}) => {
      if (key.ctrl && key.name === 'c') {
        cleanup();
        output.write('\n');
        reject(new Error('Password entry cancelled.'));
      } else if (key.name === 'return' || key.name === 'enter') {
        cleanup();
        output.write('\n');
        resolve(password);
      } else if (key.name === 'backspace') {
        if (password.length) {
          password = password.slice(0, -1);
          output.write('\b \b');
        }
      } else if (!key.ctrl && !key.meta && character) {
        password += character;
        output.write('*');
      }
    };

    output.write(label);
    readline.emitKeypressEvents(input);
    input.setRawMode(true);
    input.resume();
    input.on('keypress', onKeypress);
  });
}

async function main() {
  const [fullName, email, unexpectedArgument] = process.argv.slice(2);
  if (!fullName || !email || unexpectedArgument) {
    console.error('Usage: npm run create-platform-admin -- "Full Name" email@example.com');
    process.exitCode = 1;
    return;
  }

  const password = await promptPassword('Choose a password (input hidden): ');
  const confirmation = await promptPassword('Confirm the password: ');
  if (password !== confirmation) throw new Error('The passwords do not match.');

  const parsed = S.userCreate.safeParse({
    full_name: fullName, email, password, role: 'ADMIN', position: 'Platform administrator',
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) console.error(`  ${issue.path.join('.')}: ${issue.message}`);
    process.exitCode = 1;
    return;
  }

  await initDatabase();
  const database = getSystemDb();
  const result = await runWithDatabase(database, { platform: true, organization: null }, () => users.create(parsed.data, null, 'cli'));
  console.log(`Platform administrator created: ${result.user.full_name} <${result.user.email}>.`);
}

main()
  .catch((error) => {
    console.error(`Could not create the platform administrator: ${error.message}`);
    if (error.code) console.error(describeConnectionError(error));
    process.exitCode = 1;
  })
  .finally(() => closeDb());
