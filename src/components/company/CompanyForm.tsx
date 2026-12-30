'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { COMPANY_LENGTH } from '@/lib/auth/sign-up-fields';
import type { Company } from '@/lib/company/core';
import type { CompanyProblems } from '@/lib/company/input';
import look from '../look/look.module.css';
import { useEntry } from '../look/useEntry';
import { Icon } from '../shell/Icons';
import { Alert, Button, cx, Field, FormRow, Input, Textarea, useToast } from '../ui';
import styles from './company.module.css';
import { Letterhead } from './Letterhead';
import { Logo } from './Logo';
import { logoFrom, type ChosenLogo } from './logo-file';

type Saved = { saved: true; company: Company };
type Refused = { problems: CompanyProblems; message?: string };

/** What a company says about itself, beside the paper it will say it on. */
export function CompanyForm({
  company,
  ownName,
}: {
  /** Without a name where they do business in their own. */
  company: Company;
  ownName: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<Omit<Company, 'logo'>>(company);
  const [logo, setLogo] = useState<Company['logo'] | ChosenLogo>(company.logo);
  const [unfit, setUnfit] = useState('');
  const { form, problems, message, pending, save, forget } = useEntry<CompanyProblems, Saved>({
    noun: 'company',
    id: null,
    onSave: async (_, data) => {
      if (logo && 'file' in logo) data.set('logo', logo.file, 'logo.png');
      else if (!logo) data.set('remove', '1');
      const answer = await fetch('/api/company', { method: 'POST', body: data });
      return (await answer.json()) as Saved | Refused;
    },
    onSaved: (_, saved) => {
      forget();
      setLogo(saved.company.logo);
      toast.success('Company saved');
      router.refresh();
    },
  });
  const choose = async (chosen: File | undefined) => {
    if (!chosen) return;
    const next = await logoFrom(chosen);
    setUnfit('problem' in next ? next.problem : '');
    if (!('problem' in next)) setLogo(next);
  };
  const wrong = unfit || problems.logo;
  return (
    <div className={styles.columns}>
      <form
        ref={form}
        className="card form"
        noValidate
        onInput={({ currentTarget }) => {
          const data = new FormData(currentTarget);
          const text = (name: string) => String(data.get(name) ?? '').trim();
          setTyped({
            name: text('name'),
            address: text('address'),
            phone: text('phone'),
            email: text('email'),
          });
        }}
        onSubmit={(event) => {
          event.preventDefault();
          // A picture that was no use isn't part of it.
          setUnfit('');
          save(new FormData(event.currentTarget));
        }}
      >
        {message && <Alert tone="error">{message}</Alert>}
        <div className="field">
          <span className="field-label" id="logo-label">
            Logo
          </span>
          <div className={styles.logo}>
            <label className={cx(styles.tile, !logo && styles.empty)}>
              {logo ? (
                <Logo logo={logo} width={220} height={64} />
              ) : (
                <>
                  <Icon name="upload" size={20} />
                  Add logo
                </>
              )}
              <input
                ref={file}
                type="file"
                accept="image/*"
                aria-labelledby="logo-label"
                aria-invalid={wrong ? true : undefined}
                aria-describedby={wrong ? 'logo-wrong' : undefined}
                onChange={({ target }) => {
                  void choose(target.files?.[0]);
                  // So that the same picture can be chosen again.
                  target.value = '';
                }}
              />
            </label>
            {logo && (
              <div className={styles.acts}>
                <Button onClick={() => file.current?.click()}>Replace</Button>
                <Button
                  onClick={() => {
                    setLogo(null);
                    setUnfit('');
                    file.current?.focus();
                  }}
                >
                  Remove
                </Button>
              </div>
            )}
          </div>
          {wrong && (
            <span className="field-error" id="logo-wrong" role="alert">
              {wrong}
            </span>
          )}
        </div>
        <Field label="Name" error={problems.name}>
          <Input
            name="name"
            defaultValue={company.name}
            placeholder={ownName}
            autoComplete="organization"
            maxLength={COMPANY_LENGTH}
          />
        </Field>
        <Field label="Address" error={problems.address}>
          <Textarea
            name="address"
            defaultValue={company.address ?? ''}
            autoComplete="street-address"
            rows={3}
          />
        </Field>
        <FormRow>
          <Field label="Phone" error={problems.phone}>
            <Input
              name="phone"
              type="tel"
              defaultValue={company.phone ?? ''}
              autoComplete="tel"
              maxLength={40}
            />
          </Field>
          <Field label="Email" error={problems.email}>
            <Input
              name="email"
              type="email"
              defaultValue={company.email ?? ''}
              autoComplete="email"
              maxLength={254}
            />
          </Field>
        </FormRow>
        <div className={look.end}>
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
      <div className={styles.paper} role="img" aria-label="Letterhead">
        <Letterhead company={{ ...typed, name: typed.name || ownName, logo }} />
        <div className={styles.letter} />
      </div>
    </div>
  );
}
