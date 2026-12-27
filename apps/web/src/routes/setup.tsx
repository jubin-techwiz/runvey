import { zodResolver } from '@hookform/resolvers/zod';
import { SetupRequest, SignedInResponse } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { api } from '@/api/client.ts';
import { AuthLayout } from '@/auth/AuthLayout.tsx';
import { AccountFields, withPasswordRules } from '@/auth/account-fields.tsx';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { publicPage } from '@/auth/require-session.ts';
import { startSession } from '@/auth/session.tsx';
import { FormAlert, FormField } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { Input } from '@/ui/input.tsx';

export const Route = createFileRoute('/setup')({
  beforeLoad: ({ context }) => publicPage('setup', { context, search: {} }),
  component: SetupPage,
});

const SetupForm = withPasswordRules(SetupRequest);

function SetupPage() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [failure, setFailure] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof SetupForm>, unknown, SetupRequest>({
    resolver: zodResolver(SetupForm),
    mode: 'onTouched',
    defaultValues: { setupCode: '', username: '', displayName: '', password: '' },
  });

  const onSubmit = handleSubmit(async (body) => {
    setFailure(null);
    try {
      const { user } = await api('POST', '/auth/setup', { body, schema: SignedInResponse });
      startSession(queryClient, user);
      await router.navigate({ to: '/' });
    } catch (err) {
      setFailure(formErrorMessage(err));
    }
  });

  return (
    <AuthLayout
      title="Set up Runvey"
      description="Enter the setup code from the server log, then create the owner account."
    >
      <form noValidate onSubmit={onSubmit} className="grid gap-4">
        <FormAlert message={failure} />
        <FormField
          label="Setup code"
          hint="Shown once when the server starts: Setup code: …"
          error={errors.setupCode?.message}
        >
          <Input autoComplete="off" spellCheck={false} autoFocus {...register('setupCode')} />
        </FormField>
        <AccountFields register={register} errors={errors} />
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Creating account…' : 'Create owner account'}
        </Button>
      </form>
    </AuthLayout>
  );
}
