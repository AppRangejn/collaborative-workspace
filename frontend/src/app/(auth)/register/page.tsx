import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthForm } from '@/components/auth/auth-form';
import { SkeletonList } from '@/components/ui/states';
import { safeNextPath } from '@/lib/auth/routes';
import { register } from '../actions';

export const metadata: Metadata = { title: 'Create your account' };

interface Props {
  searchParams: Promise<{ next?: string | string[] }>;
}

async function Form({ searchParams }: Props) {
  const { next } = await searchParams;
  return <AuthForm mode="register" action={register} next={safeNextPath(typeof next === 'string' ? next : undefined)} />;
}

export default function RegisterPage(props: Props) {
  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">Create your account</h1>
      <p className="mb-6 text-sm text-zinc-500">Collab Docs</p>
      <Suspense fallback={<SkeletonList rows={3} label="Loading form" />}>
        <Form searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
