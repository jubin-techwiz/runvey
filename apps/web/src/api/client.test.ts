import { AuthState, WorkspaceList } from '@runvey/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeApi } from '@/test/fake-api.ts';
import { ApiError, api, setCurrentWorkspace } from './client.ts';

describe('api client', () => {
  afterEach(() => setCurrentWorkspace(null));

  it('client parses with the contract and surfaces ApiError', async () => {
    installFakeApi({
      'GET /api/auth/state': () => ({ body: { state: 'login' } }),
      'POST /api/auth/login': () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Wrong username or password.' } },
      }),
      'GET /api/broken': () => ({ body: { state: 'nonsense' } }),
    });
    await expect(api('GET', '/auth/state', { schema: AuthState })).resolves.toEqual({
      state: 'login',
    });
    const failed = api('POST', '/auth/login', {
      body: { login: 'a', password: 'b' },
      schema: AuthState,
    });
    await expect(failed).rejects.toBeInstanceOf(ApiError);
    await expect(failed).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
      message: 'Wrong username or password.',
    });
    await expect(api('GET', '/broken', { schema: AuthState })).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('a network failure is an ApiError with status 0', async () => {
    const fake = installFakeApi();
    fake.fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(api('GET', '/workspaces', { schema: WorkspaceList })).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK',
      message: "Can't reach Runvey. Check that the server is running.",
    });
  });

  it('workspace header is sent', async () => {
    const fake = installFakeApi();
    await api('GET', '/workspaces', { schema: WorkspaceList });
    expect(fake.calls[0]?.headers.get('x-runvey-workspace')).toBeNull();
    setCurrentWorkspace('w-team');
    await api('GET', '/workspaces', { schema: WorkspaceList, query: { q: 'a b' } });
    expect(fake.calls[1]?.headers.get('x-runvey-workspace')).toBe('w-team');
    expect(fake.calls[1]?.path).toBe('/api/workspaces?q=a+b');
  });
});
