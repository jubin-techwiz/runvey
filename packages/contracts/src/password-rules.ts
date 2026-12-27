// The rules for choosing a password, shared by the server (which enforces them) and the web app
// (which shows them while you type), so both give the same sentence.

export const MIN_PASSWORD_LENGTH = 12;
// Bounds the work a single request can ask for.
export const MAX_PASSWORD_LENGTH = 1024;

// Passwords of 12 or more characters that still appear in breach lists. The length minimum already
// rules out most common passwords, so a short list covers the rest.
const COMMON = new Set([
  '123456789012',
  '1234567890123',
  '12345678901234',
  '123456789123',
  '111111111111',
  '000000000000',
  '123123123123',
  'qwertyuiopas',
  'qwertyuiop123',
  'qwerty123456',
  '1q2w3e4r5t6y',
  '1qaz2wsx3edc',
  'zaq12wsxcde3',
  'asdfghjkl123',
  'passwordpassword',
  'password1234',
  'password12345',
  'password123456',
  'password@123',
  'password!123',
  'p@ssw0rd1234',
  'iloveyou1234',
  'welcome12345',
  'welcome@1234',
  'changeme1234',
  'letmein12345',
  'administrator',
  'admin1234567',
  'adminadmin123',
  'trustno1trustno1',
  'abcdefghijkl',
  'abcd12345678',
  'abc123456789',
  'football1234',
  'baseball1234',
  'superman1234',
  'monkey123456',
  'dragon123456',
  'sunshine1234',
  'princess1234',
  'starwars1234',
  'whatever1234',
  'qwertyqwerty',
  'asdfasdfasdf',
  'aaaaaaaaaaaa',
  'runveyrunvey',
  'runvey123456',
  'runveypassword',
]);

// A run such as "abcdefghijklm" or "987654321098": counting up or down by one the whole way.
function isSequence(s: string): boolean {
  if (s.length < 6) return false;
  const codes = [...s.toLowerCase()].map((c) => c.charCodeAt(0));
  const step = (codes[1] ?? 0) - (codes[0] ?? 0);
  if (Math.abs(step) !== 1) return false;
  return codes.every((c, i) => {
    if (i === 0) return true;
    const prev = codes[i - 1] ?? 0;
    // 9 → 0 continues a counting run in either direction.
    return (
      c - prev === step ||
      (step === 1 && prev === 57 && c === 48) ||
      (step === -1 && prev === 48 && c === 57)
    );
  });
}

// Why a password is not acceptable, as a sentence to show the person, or undefined.
// Length matters far more than composition rules (NIST SP 800-63B).
export function passwordProblem(password: string, username?: string): string | undefined {
  if (password.length < MIN_PASSWORD_LENGTH)
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH)
    return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (username && username.length >= 3 && password.toLowerCase().includes(username.toLowerCase())) {
    return "Don't include your username in your password.";
  }
  if (/^(.)\1+$/.test(password)) return "Don't repeat a single character.";
  if (COMMON.has(password.toLowerCase()) || isSequence(password)) {
    return 'That password is too common. Pick something less predictable.';
  }
  return undefined;
}
