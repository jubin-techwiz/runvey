import { isApiError } from '@/api/client.ts';

// The message to show for a failed sign-in form. Server messages are written for people,
// so they are shown as they are; anything else gets a generic line.
export function formErrorMessage(err: unknown): string {
  return isApiError(err) ? err.message : 'Something went wrong. Try again.';
}
