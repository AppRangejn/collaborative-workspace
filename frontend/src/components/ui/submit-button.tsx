'use client';

import { useFormStatus } from 'react-dom';
import { Button, type ButtonProps } from './button';

export function SubmitButton(props: Omit<ButtonProps, 'type' | 'pending'>) {
  const { pending } = useFormStatus();
  return <Button type="submit" pending={pending} {...props} />;
}
