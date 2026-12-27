import { PERSONAL_WORKSPACE, SIGNED_IN_USER } from './fake-api.ts';

// Shared test data beyond the defaults in fake-api.ts.

export const TEAM_WORKSPACE = {
  ...PERSONAL_WORKSPACE,
  id: 'w-team',
  name: 'QA team',
  kind: 'team',
  memberCount: 2,
} as const;

export const OWNER_MEMBER = {
  userId: SIGNED_IN_USER.id,
  username: SIGNED_IN_USER.username,
  displayName: SIGNED_IN_USER.displayName,
  email: null,
  role: 'owner',
  status: 'active',
  addedAt: '2026-12-27T00:00:00.000Z',
} as const;

export const EDITOR_MEMBER = {
  userId: 'u2',
  username: 'pat',
  displayName: 'Pat Lee',
  email: 'pat@example.com',
  role: 'editor',
  status: 'active',
  addedAt: '2026-12-27T00:00:00.000Z',
} as const;

// Makes the team workspace the one the app opens in.
export function preferTeamWorkspace(): void {
  localStorage.setItem('runvey.workspace', TEAM_WORKSPACE.id);
}
