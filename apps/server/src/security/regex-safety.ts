import v8 from 'node:v8';

// Catastrophic backtracking (ReDoS): a pattern like /(a+)+$/ against "aaaa…!" takes exponential
// time and, because JavaScript is single-threaded, freezes the whole server. Several features take
// patterns from users, AI output or imported files.
//
// V8 can fall back to a linear-time engine when a match backtracks too much. The flag is
// experimental and can be set at runtime; importing this module sets it, so src/index.ts imports
// it first. Patterns the linear engine can't run (back-references, look-around) keep the normal one.
v8.setFlagsFromString('--enable-experimental-regexp-engine-on-excessive-backtracks');

export const MAX_PATTERN_LENGTH = 500;

// A pattern from outside Runvey: length-capped so a huge pattern can't burn compile time.
export function userRegex(pattern: string, flags?: string): RegExp {
  if (pattern.length > MAX_PATTERN_LENGTH) {
    throw new Error('Regular expression is too long (500 characters maximum)');
  }
  return new RegExp(pattern, flags);
}
