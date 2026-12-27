import { zodResolver } from '@hookform/resolvers/zod';
import { AcceptInvitationRequest, InvitationInfo, SignedInResponse } from '@runvey/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { api } from '@/api/client.ts';
import { AuthLayout } from '@/auth/AuthLayout.tsx';
import { AccountFields, withPasswordRules } from '@/auth/account-fields.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { startSession } from '@/auth/session.tsx';
import { FormAlert } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { Skeleton } from '@/ui/skeleton.tsx';

export const Route = createFileRoute('/accept-invite')({
  component: AcceptInvitePage,
});

// The token travels in the fragment (#token=…), so it never reaches server logs or a
// Referer header. It is read once and then dropped from the address bar.
function tokenFrom(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, '')).get('token') ?? '';
}

const AccountForm = withPasswordRules(AcceptInvitationRequest.omit({ token: true }));
type AccountForm = z.output<typeof AccountForm>;

function AcceptInvitePage() {
  const router = useRouter();
  const [token] = useState(() => {
    const value = tokenFrom(router.state.location.hash);
    if (value) void router.navigate({ to: '/accept-invite', hash: '', replace: true });
    return value;
  });
  const invitation = useQuery({
    queryKey: ['invitation', token],
    queryFn: ({ signal }) =>
      api('POST', '/invitations/preview', { body: { token }, schema: InvitationInfo, signal }),
    enabled: token !== '',
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });

  let body: ReactNode;
  if (!token)
    body = (
      <FormAlert message="This invitation link is not complete. Open the link from your invitation again." />
    );
  else if (invitation.isPending) body = <Skeleton className="h-40 w-full" />;
  else if (invitation.isError) body = <FormAlert message={formErrorMessage(invitation.error)} />;
  else body = <AcceptForm token={token} info={invitation.data} />;

  return <AuthLayout title="Join Runvey">{body}</AuthLayout>;
}

function AcceptForm({ token, info }: { token: string; info: InvitationInfo }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [failure, setFailure] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof AccountForm>, unknown, AccountForm>({
    resolver: zodResolver(AccountForm),
    mode: 'onTouched',
    defaultValues: { username: '', displayName: '', password: '' },
  });

  const onSubmit = handleSubmit(async (account) => {
    setFailure(null);
    try {
      const { user } = await api('POST', '/invitations/accept', {
        body: { token, ...account },
        schema: SignedInResponse,
      });
      startSession(queryClient, user);
      await router.navigate({ to: '/' });
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  });

  return (
    <form noValidate onSubmit={onSubmit} className="grid gap-4">
      <p className="text-sm text-muted-text">
        {info.workspaceName
          ? `You're invited to the ${info.workspaceName} workspace as ${info.role}.`
          : `You're invited to Runvey as ${info.role}.`}{' '}
        Create your account to join.
      </p>
      <FormAlert message={failure} />
      <AccountFields register={register} errors={errors} />
      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Creating account…' : 'Create account'}
      </Button>
    </form>
  );
}
