import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthForm } from '@/components/auth/auth-form';
import { SkeletonList } from '@/components/ui/states';
import { safeNextPath } from '@/lib/auth/routes';
import { login } from '../actions';

export const metadata: Metadata = { title: 'Sign in' };

interface Props {
  searchParams: Promise<{ next?: string | string[] }>;
}

async function Form({ searchParams }: Props) {
  const { next } = await searchParams;
  return <AuthForm mode="login" action={login} next={safeNextPath(typeof next === 'string' ? next : undefined)} />;
}

export default function LoginPage(props: Props) {
  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">Sign in</h1>
      <p className="mb-6 text-sm text-zinc-500">Collab Docs</p>
      <Suspense fallback={<SkeletonList rows={3} label="Loading form" />}>
        <Form searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
