'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { saveOwnDetailsAction } from '@/app/(manager)/own-details';
import type { DetailErrors, OwnDetails } from '@/lib/auth/own-details';
import { Alert } from '../ui';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Input } from '../ui/Forms';
import { useToast } from '../ui/Toast';
import { useMember } from './member';
import { ChangeEmail, ChangePassword, OwnLogin } from './OwnLogin';

/**
 * Where somebody says who they are, at which number tenants reach whoever runs the company, and what
 * they sign in with.
 */
export function YourDetails({
  details,
  email,
  several,
  open,
  close,
}: {
  details: OwnDetails;
  email: string;
  several?: boolean;
  open: boolean;
  close: () => void;
}) {
  const toast = useToast();
  const runsIt = useMember().role === 'MANAGER';
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [problems, setProblems] = useState<DetailErrors & { form?: string }>({});
  const [changing, setChanging] = useState<'email' | 'password' | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);
  const leave = () => {
    setProblems({});
    close();
  };
  const back = () => setChanging(null);
  const changed = (words: string) => {
    const typed = new FormData(form.current ?? undefined);
    back();
    // Whatever else they have typed isn't saved yet.
    if ([...typed].every(([key, value]) => value === details[key as keyof OwnDetails])) leave();
    toast.success(words);
  };
  const field = (key: keyof OwnDetails) => ({
    name: key,
    defaultValue: details[key],
    onChange: () => problems[key] && setProblems({ ...problems, [key]: undefined }),
  });
  const login = { email, several, close: back, done: changed };
  return (
    <>
      <Dialog
        open={open}
        onClose={leave}
        title="Your details"
        size="sm"
        footer={
          <>
            <Button onClick={leave}>Cancel</Button>
            <Button type="submit" form={id} variant="primary" disabled={pending}>
              {pending ? 'Saving…' : 'Save'}
            </Button>
          </>
        }
      >
        {open && (
          <form
            id={id}
            ref={form}
            className="form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              const typed = new FormData(event.currentTarget);
              const value = (key: keyof OwnDetails) => String(typed.get(key) ?? '');
              start(async () => {
                try {
                  const wrong = await saveOwnDetailsAction({
                    name: value('name'),
                    company: value('company'),
                    phone: value('phone'),
                  });
                  if (wrong) return setProblems(wrong);
                  toast.success('Details saved.');
                  leave();
                } catch {
                  setProblems({ form: 'That was not saved. Try again.' });
                }
              });
            }}
          >
            {problems.form && <Alert tone="error">{problems.form}</Alert>}
            <Field label="Name" error={problems.name}>
              <Input {...field('name')} autoComplete="name" required maxLength={100} />
            </Field>
            {runsIt && (
              <Field label="Company" optional error={problems.company}>
                <Input {...field('company')} autoComplete="organization" maxLength={120} />
              </Field>
            )}
            <Field
              label="Phone"
              optional
              hint={runsIt ? 'Shown to your tenants.' : undefined}
              error={problems.phone}
            >
              <Input {...field('phone')} type="tel" autoComplete="tel" maxLength={40} />
            </Field>
            <OwnLogin label="Email" email={email} change={() => setChanging('email')} />
            <OwnLogin label="Password" change={() => setChanging('password')} />
          </form>
        )}
      </Dialog>
      {changing === 'email' && <ChangeEmail {...login} />}
      {changing === 'password' && <ChangePassword {...login} />}
    </>
  );
}
