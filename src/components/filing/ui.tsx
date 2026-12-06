import type { ComponentProps, PropsWithChildren } from 'react';
import { PrimaryButton, SecondaryButton } from '../control-center/SettingsUI';
import { classNames } from '../../lib/utils';

export const heading = 'text-base font-semibold text-content-primary dark:text-[#F3F7FD]';
export const muted = 'text-sm text-content-secondary dark:text-[#A9B7C9]';
export const small = 'text-xs text-content-secondary dark:text-[#8EA0B8]';
export const panel = 'rounded-2xl border border-border-medium bg-surface-page p-4 dark:border-white/10 dark:bg-[#1B2636]';
export const linkButton = 'text-sm font-medium text-[#2563EB] hover:underline disabled:opacity-50 dark:text-[#7CB8FF]';

type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';
const tones: Record<Tone, string> = {
  neutral: 'border-border-medium text-content-secondary dark:border-white/15 dark:text-[#C9D6E6]',
  good: 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-200',
  warn: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200',
  bad: 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-400/30 dark:bg-rose-400/10 dark:text-rose-200',
  info: 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-400/30 dark:bg-sky-400/10 dark:text-sky-200'
};

export const Badge = ({ tone = 'neutral', children }: PropsWithChildren<{ tone?: Tone }>) => (
  <span className={classNames('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', tones[tone])}>{children}</span>
);

export const Notice = ({ tone = 'info', children }: PropsWithChildren<{ tone?: Tone }>) => (
  <p role="status" className={classNames('rounded-xl border px-3 py-2 text-sm', tones[tone])}>{children}</p>
);

export const Check = ({ id, label, checked, onChange, disabled }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) => (
  <label htmlFor={id} className="inline-flex items-center gap-2 text-sm text-content-primary dark:text-[#F3F7FD]">
    <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)}
      className="h-4 w-4 rounded border-border-medium dark:border-white/20 dark:bg-[#111926]" />
    {label}
  </label>
);

export const formatWhen = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'never');

// Shared buttons lack dark variants; add them locally rather than change other pages.
export const Primary = ({ className, ...props }: ComponentProps<typeof PrimaryButton>) => (
  <PrimaryButton {...props} className={classNames('disabled:opacity-50 dark:bg-[#3B82F6] dark:hover:bg-[#2563EB]', className)} />
);
export const Secondary = ({ className, ...props }: ComponentProps<typeof SecondaryButton>) => (
  <SecondaryButton {...props} className={classNames('dark:border-white/15 dark:bg-transparent dark:text-[#F3F7FD] dark:hover:bg-white/5', className)} />
);
