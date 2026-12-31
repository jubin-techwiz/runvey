// Playwright's messages carry terminal colour codes (its call log is dimmed) and trailing spaces.
// Neither means anything on a web page, so they're removed before a message is stored or shown.

// biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI escapes start with ESC.
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

export function cleanErrorText(message: string): string {
  return message
    .replace(ANSI, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trimEnd();
}
