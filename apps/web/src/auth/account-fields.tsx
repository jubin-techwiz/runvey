import { passwordProblem } from '@runvey/contracts';
import type { FieldErrors, UseFormRegister } from 'react-hook-form';
import type { z } from 'zod';
import { FormField } from '@/components/FormField.tsx';
import { Input } from '@/ui/input.tsx';

type AccountValues = { username: string; displayName: string; password: string };

// The same strength rules the server applies, so the problem shows next to the field
// before the form is sent.
export function withPasswordRules<T extends z.ZodType<AccountValues>>(schema: T) {
  return schema.superRefine((value, ctx) => {
    const problem = passwordProblem(value.password, value.username);
    if (problem) ctx.addIssue({ code: 'custom', path: ['password'], message: problem });
  });
}

// Username, display name and a new password: shared by first-run setup and invitations.
export function AccountFields<V extends AccountValues>({
  register,
  errors,
}: {
  register: UseFormRegister<V>;
  errors: FieldErrors<AccountValues>;
}) {
  const reg = register as unknown as UseFormRegister<AccountValues>;
  return (
    <>
      <FormField label="Username" error={errors.username?.message}>
        <Input autoComplete="username" {...reg('username')} />
      </FormField>
      <FormField label="Display name" error={errors.displayName?.message}>
        <Input autoComplete="name" {...reg('displayName')} />
      </FormField>
      <FormField
        label="Password"
        hint="Use at least 12 characters."
        error={errors.password?.message}
      >
        <Input type="password" autoComplete="new-password" {...reg('password')} />
      </FormField>
    </>
  );
}
