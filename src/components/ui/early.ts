import { useEffect, useRef, type RefObject } from 'react';

/**
 * Hands over what a form holds once the page has loaded its script. Somebody on a slow phone has begun
 * by then, or the browser has filled in what it knows. React doesn't notice either, and puts its own
 * values back at the next change.
 */
export function useEarly(
  form: RefObject<HTMLFormElement | null>,
  take: (early: FormData) => void,
): void {
  const first = useRef(take);
  useEffect(() => {
    if (form.current) first.current(new FormData(form.current));
  }, [form]);
}
