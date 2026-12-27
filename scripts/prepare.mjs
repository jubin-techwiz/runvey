// Installs the git hooks for contributors. Skipped where there is no git checkout,
// such as a container build or an unpacked source archive.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (!existsSync('.git')) {
  console.log('prepare: no git checkout, skipping hook install');
} else {
  execFileSync('lefthook', ['install'], { stdio: 'inherit' });
}
