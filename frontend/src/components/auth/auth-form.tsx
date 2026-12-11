'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import type { ActionResult } from '@/lib/api/action-result';
import { Alert } from '../ui/alert';
import { Field, Input } from '../ui/field';
import { SubmitButton } from '../ui/submit-button';

interface AuthFormProps {
  mode: 'login' | 'register';
  action: (previous: ActionResult | null, formData: FormData) => Promise<ActionResult>;
  next: string;
}

export function AuthForm({ mode, action, next }: AuthFormProps) {
  const [state, formAction] = useActionState(action, null);
  const isRegister = mode === 'register';
  const query = next !== '/workspaces' ? `?next=${encodeURIComponent(next)}` : '';

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate={false}>
      <input type="hidden" name="next" value={next} />
      {isRegister && (
        <Field label="Name" htmlFor="name">
          <Input id="name" name="name" autoComplete="name" required maxLength={100} />
        </Field>
      )}
      <Field label="Email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required maxLength={320} />
      </Field>
      <Field label="Password" htmlFor="password" error={state && !state.ok ? state.fieldErrors?.password : undefined}>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete={isRegister ? 'new-password' : 'current-password'}
          required
          minLength={isRegister ? 8 : undefined}
          maxLength={128}
        />
      </Field>
      {state && !state.ok && <Alert tone="error">{state.error}</Alert>}
      <SubmitButton>{isRegister ? 'Create account' : 'Sign in'}</SubmitButton>
      <p className="text-center text-sm text-zinc-600">
        {isRegister ? 'Already have an account? ' : 'New here? '}
        <Link href={`${isRegister ? '/login' : '/register'}${query}`} className="font-medium text-zinc-900 underline underline-offset-4">
          {isRegister ? 'Sign in' : 'Create an account'}
        </Link>
      </p>
    </form>
  );
}
