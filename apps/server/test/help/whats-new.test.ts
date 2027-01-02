import { describe, expect, it } from 'vitest';
import { parseWhatsNew } from '../../src/help/whats-new.ts';

const CHANGELOG = `# Changelog

## [0.4.0](https://github.com/o/r/compare/v0.3.0...v0.4.0) (2027-01-02)


### Features

* **ai:** explain a failed run with AI ([a1b2c3d](https://github.com/o/r/commit/a1b2c3d))
* fix a broken selector with AI ([d4e5f6a](https://github.com/o/r/commit/d4e5f6a))

### Bug Fixes

* **server:** a fix nobody reads ([aaaaaaa](https://github.com/o/r/commit/aaaaaaa))

## [0.3.1](https://github.com/o/r/compare/v0.3.0...v0.3.1) (2027-01-01)

### Bug Fixes

* only fixes here ([bbbbbbb](https://github.com/o/r/commit/bbbbbbb))

## [0.3.0](https://github.com/o/r/compare/v0.2.0...v0.3.0) (2026-12-31)

### Features

* **apis:** start POST and PUT requests with an example body ([3e8d484](https://github.com/o/r/commit/3e8d484))
* **apis:** start POST and PUT requests with an example body ([a9a839f](https://github.com/o/r/commit/a9a839f))
* **web:** edit a workflow on the canvas ([2bb5eaa](https://github.com/o/r/commit/2bb5eaa))

## [0.2.0](https://github.com/o/r/compare/v0.1.0...v0.2.0) (2026-12-29)

### Features

* schedules ([ccccccc](https://github.com/o/r/commit/ccccccc))

## [0.1.0](https://github.com/o/r/compare/v0.0.0...v0.1.0) (2026-12-27)

### Features

* first release ([ddddddd](https://github.com/o/r/commit/ddddddd))
`;

describe('parseWhatsNew', () => {
  it('features only, scopes and links stripped', () => {
    const { releases } = parseWhatsNew(CHANGELOG);
    expect(releases[0]).toEqual({
      version: '0.4.0',
      date: '2027-01-02',
      features: ['Explain a failed run with AI', 'Fix a broken selector with AI'],
    });
  });

  it('duplicates dropped', () => {
    expect(parseWhatsNew(CHANGELOG).releases[1]?.features).toEqual([
      'Start POST and PUT requests with an example body',
      'Edit a workflow on the canvas',
    ]);
  });

  it('a release without features is skipped, and 3 releases are kept', () => {
    expect(parseWhatsNew(CHANGELOG).releases.map((r) => r.version)).toEqual([
      '0.4.0',
      '0.3.0',
      '0.2.0',
    ]);
  });

  it('fewer than 3 releases', () => {
    const one = CHANGELOG.slice(0, CHANGELOG.indexOf('## [0.3.1]'));
    expect(parseWhatsNew(one).releases.map((r) => r.version)).toEqual(['0.4.0']);
  });

  it('an empty changelog', () => {
    expect(parseWhatsNew('')).toEqual({ releases: [] });
    expect(parseWhatsNew('# Changelog\n')).toEqual({ releases: [] });
  });

  it('a heading without a link or date still parses', () => {
    expect(parseWhatsNew('## 1.0.0\n\n### Features\n\n* a thing\n').releases).toEqual([
      { version: '1.0.0', date: null, features: ['A thing'] },
    ]);
  });
});
