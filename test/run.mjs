// Most tests need two things that are not in the repository: copies of real saves and game data.
// Without them, only the tests that need neither are run, and that is said out loud.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const full = existsSync(join(here, 'fixtures', 'profile_1', 'persist.roster.json')) && existsSync(join(here, '..', 'data', 'gamedata.base.json'));
const files = full ? readdirSync(here).filter(f => f.endsWith('.test.mjs')) : ['portable.test.mjs'];
if (!full) console.log('Running the portable tests only. The others need the maintainer\'s save copies (test/fixtures), which are not published.\n');
process.exit(spawnSync(process.execPath, ['--test', ...files.map(f => join(here, f))], { stdio: 'inherit' }).status ?? 1);
