import { zodResolver } from '@hookform/resolvers/zod';
import { LoginRequest, SignedInResponse } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { api } from '@/api/client.ts';
import { AuthLayout } from '@/auth/AuthLayout.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { publicPage, safeNext } from '@/auth/require-session.ts';
import { startSession } from '@/auth/session.tsx';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';

type LoginSearch = { next?: string | undefined };

export const Route = createFileRoute('/login')({
  validateSearch: (search: Record<string, unknown>): LoginSearch =>
    typeof search.next === 'string' ? { next: search.next } : {},
  beforeLoad: ({ context, search }) => publicPage('login', { context, search }),
  component: LoginPage,
});

function LoginPage() {
  const { next } = Route.useSearch();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [failure, setFailure] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    resetField,
    setFocus,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof LoginRequest>, unknown, LoginRequest>({
    resolver: zodResolver(LoginRequest),
    defaultValues: { login: '', password: '' },
  });

  const onSubmit = handleSubmit(async (body) => {
    setFailure(null);
    try {
      const { user } = await api('POST', '/auth/login', { body, schema: SignedInResponse });
      startSession(queryClient, user);
      await router.navigate({ href: safeNext(next) });
    } catch (err) {
      setFailure(formErrorMessage(err));
      resetField('password');
      setFocus('password');
    }
  });

  return (
    <AuthLayout title="Sign in to Runvey">
      <form noValidate onSubmit={onSubmit} className="grid gap-4">
        <FormAlert message={failure} />
        <FormField label="Username or email" error={errors.login?.message}>
          <Input autoComplete="username" autoFocus {...register('login')} />
        </FormField>
        <FormField label="Password" error={errors.password?.message}>
          <Input type="password" autoComplete="current-password" {...register('password')} />
        </FormField>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </Button>
        <p className="text-xs text-muted-text">
          Forgot your password? Ask a Runvey admin to reset it. Email reset comes with notifications
          in a later release.
        </p>
      </form>
    </AuthLayout>
  );
}
