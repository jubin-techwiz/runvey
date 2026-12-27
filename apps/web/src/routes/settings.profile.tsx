import { zodResolver } from '@hookform/resolvers/zod';
import { ChangePasswordRequest, OkResponse, passwordProblem } from '@runvey/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { api } from '@/api/client.ts';
import { sessionsQuery, useSignedInUser } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { ErrorState } from '@/components/ErrorState.tsx';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { toast } from '@/components/Toaster.tsx';
import { formatDateTime } from '@/settings/format.ts';
import { SettingsCard, SettingsPage } from '@/settings/SettingsPage.tsx';
import { describeUserAgent } from '@/settings/user-agent.ts';
import { Badge } from '@/ui/badge.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';

export const Route = createFileRoute('/settings/profile')({ component: ProfilePage });

function ProfilePage() {
  const user = useSignedInUser();
  return (
    <SettingsPage title="Profile" description="Your account on this Runvey instance.">
      {user ? (
        <SettingsCard title="Account">
          <dl className="grid gap-3 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted-text">Display name</dt>
            <dd className="text-text">{user.displayName}</dd>
            <dt className="text-muted-text">Username</dt>
            <dd className="font-mono text-text">{user.username}</dd>
            <dt className="text-muted-text">Email</dt>
            <dd className="text-text">{user.email ?? 'Not set'}</dd>
          </dl>
        </SettingsCard>
      ) : null}
      <ChangePassword username={user?.username ?? ''} />
      <Sessions />
    </SettingsPage>
  );
}

function ChangePassword({ username }: { username: string }) {
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<string | null>(null);
  const schema = ChangePasswordRequest.superRefine((value, ctx) => {
    const problem = passwordProblem(value.next, username);
    if (problem) ctx.addIssue({ code: 'custom', path: ['next'], message: problem });
  });
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof schema>, unknown, ChangePasswordRequest>({
    resolver: zodResolver(schema),
    mode: 'onTouched',
    defaultValues: { current: '', next: '' },
  });

  const onSubmit = handleSubmit(async (body) => {
    setFailure(null);
    try {
      await api('POST', '/auth/password', { body, schema: OkResponse });
      reset();
      toast('Password changed. Your other sessions were signed out.');
      await queryClient.invalidateQueries({ queryKey: sessionsQuery.queryKey });
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  });

  return (
    <SettingsCard
      title="Change password"
      description="Changing your password signs you out everywhere else."
    >
      <form noValidate onSubmit={onSubmit} className="grid max-w-sm gap-4">
        <FormAlert message={failure} />
        <FormField label="Current password" error={errors.current?.message}>
          <Input type="password" autoComplete="current-password" {...register('current')} />
        </FormField>
        <FormField
          label="New password"
          hint="Use at least 12 characters."
          error={errors.next?.message}
        >
          <Input type="password" autoComplete="new-password" {...register('next')} />
        </FormField>
        <div>
          <Button type="submit" disabled={isSubmitting}>
            Change password
          </Button>
        </div>
      </form>
    </SettingsCard>
  );
}

function Sessions() {
  const queryClient = useQueryClient();
  const sessions = useQuery(sessionsQuery);
  const [failure, setFailure] = useState<string | null>(null);
  const end = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) {
        await api('DELETE', `/auth/sessions/${encodeURIComponent(id)}`, { schema: OkResponse });
      }
    },
    onMutate: () => setFailure(null),
    onError: (err) => setFailure(formErrorMessage(err)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionsQuery.queryKey }),
  });

  let body: ReactNode;
  if (sessions.isPending) body = <Skeleton className="h-24 w-full" />;
  else if (sessions.isError)
    body = (
      <ErrorState
        title="Couldn't load your sessions"
        body={formErrorMessage(sessions.error)}
        onRetry={() => void sessions.refetch()}
      />
    );
  else {
    const others = sessions.data.sessions.filter((s) => !s.current);
    body = (
      <div className="grid gap-3">
        <FormAlert message={failure} />
        <div className="overflow-x-auto">
          <table aria-label="Signed-in sessions" className="w-full text-left text-sm">
            <thead className="text-xs text-muted-text">
              <tr className="border-b border-border">
                <th scope="col" className="py-2 pr-3 font-medium">
                  Device
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Last active
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  IP address
                </th>
                <th scope="col" className="py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sessions.data.sessions.map((s) => {
                const device = describeUserAgent(s.userAgent);
                return (
                  <tr key={s.id} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3 text-text">
                      {device} {s.current ? <Badge variant="secondary">This browser</Badge> : null}
                    </td>
                    <td className="py-2 pr-3 text-muted-text">{formatDateTime(s.lastSeenAt)}</td>
                    <td className="py-2 pr-3 font-mono text-muted-text">{s.ip ?? '—'}</td>
                    <td className="py-2 text-right">
                      {s.current ? null : (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Sign out ${device}, last active ${formatDateTime(s.lastSeenAt)}`}
                          disabled={end.isPending}
                          onClick={() => end.mutate([s.id])}
                        >
                          Sign out
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {others.length > 0 ? (
          <div>
            <Button
              variant="outline"
              disabled={end.isPending}
              onClick={() => end.mutate(others.map((s) => s.id))}
            >
              Sign out other sessions
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <SettingsCard
      title="Sessions"
      description="Where you're signed in. Sign out of any you don't recognise."
    >
      {body}
    </SettingsCard>
  );
}
