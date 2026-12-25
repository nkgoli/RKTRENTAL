'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import ws from '@/components/lease-document/workspace.module.css';
import look from '@/components/look/look.module.css';
import { cx } from '@/components/ui/cx';
import { useEarly } from '@/components/ui/early';
import { checkSignature, type SignatureErrors, type SignatureValues } from './useSigning';
import styles from './signing.module.css';

/** Name, phone and consent. The email is the account's own and cannot be typed. */
export function SignForm({
  email,
  consentText,
  version,
  fullName,
  onFullName,
  disabled,
  signing,
  onSign,
}: {
  email: string;
  consentText: string;
  /** The version being signed; consent given to one never carries over to the next. */
  version: string;
  fullName: string;
  onFullName: (name: string) => void;
  disabled: boolean;
  signing: boolean;
  onSign: (values: SignatureValues) => Promise<SignatureErrors | null>;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [phone, setPhone] = useState('');
  const [agreedTo, setAgreedTo] = useState<string | null>(null);
  const [errors, setErrors] = useState<SignatureErrors>({});
  const consent = agreedTo === version && !disabled;
  // Not whether they agree: a browser can bring that back for a version that has changed since.
  useEarly(form, (early) => {
    const [name, number] = [early.get('fullName'), early.get('phone')];
    if (name !== null) onFullName(String(name));
    if (number !== null) setPhone(String(number));
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || signing) return;
    const values = { fullName, phone, consent };
    const wrong = checkSignature(values);
    setErrors(wrong);
    const [first] = Object.keys(wrong);
    if (first) return form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
    const refused = await onSign(values);
    if (refused) setErrors(refused);
  }

  const field = (key: keyof SignatureValues) => ({
    name: key,
    disabled: disabled || signing,
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `${id}-${key}-error` : undefined,
  });
  const error = (key: keyof SignatureValues) =>
    errors[key] && (
      <p className={ws.problem} id={`${id}-${key}-error`}>
        {errors[key]}
      </p>
    );

  return (
    <form
      ref={form}
      id="sign"
      className={cx(look.sec, styles.form)}
      aria-labelledby={`${id}-title`}
      onSubmit={submit}
      noValidate
    >
      <h2 id={`${id}-title`}>Sign</h2>
      <p className={styles.account}>
        {email} <a href="/sign-out">Not you?</a>
      </p>
      <div>
        <label className={ws.fieldLabel} htmlFor={`${id}-name`}>
          Full name
        </label>
        <input
          {...field('fullName')}
          id={`${id}-name`}
          className={cx(ws.control, styles.signature)}
          autoComplete="name"
          maxLength={200}
          required
          value={fullName}
          onChange={(event) => onFullName(event.target.value)}
        />
        {error('fullName')}
      </div>
      <div>
        <label className={ws.fieldLabel} htmlFor={`${id}-phone`}>
          Phone
        </label>
        <input
          {...field('phone')}
          id={`${id}-phone`}
          className={ws.control}
          type="tel"
          autoComplete="tel"
          maxLength={40}
          required
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
        {error('phone')}
      </div>
      <div>
        <label className={styles.consent}>
          <input
            {...field('consent')}
            type="checkbox"
            required
            checked={consent}
            onChange={(event) => setAgreedTo(event.target.checked ? version : null)}
          />
          <span>{consentText}</span>
        </label>
        {error('consent')}
      </div>
      <button className="btn btn-primary" type="submit" disabled={disabled || signing}>
        {signing ? 'Signing…' : 'Sign lease'}
      </button>
    </form>
  );
}
