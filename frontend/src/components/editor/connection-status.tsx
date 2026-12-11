import { cn } from '../ui/cn';
import { describeStatus, type CollabStatus } from './collab-status';

const DOT: Record<'ok' | 'warn' | 'error' | 'muted', string> = {
  ok: 'bg-emerald-500',
  warn: 'bg-amber-500',
  error: 'bg-red-500',
  muted: 'bg-zinc-400 animate-pulse',
};

export function ConnectionStatus({ status }: { status: CollabStatus }) {
  const view = describeStatus(status);
  return (
    <output className="inline-flex items-center gap-1.5 text-xs text-zinc-600" aria-live="polite" title={view.detail}>
      <span className={cn('size-2 rounded-full', DOT[view.tone])} aria-hidden />
      {view.label}
    </output>
  );
}

export function ConnectionBanner({ status }: { status: CollabStatus }) {
  const view = describeStatus(status);
  if (!view.detail || (view.tone !== 'warn' && view.tone !== 'error')) return null;
  return (
    <div
      role={view.tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-md border px-3 py-2 text-sm',
        view.tone === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900',
      )}
    >
      {view.detail}
    </div>
  );
}
