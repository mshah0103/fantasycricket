import type { FormEvent } from 'react';

/**
 * Submit handler that passes the form's data to `fn` without React's form-action reset, so a failed
 * sign-in keeps the email the person typed.
 */
export function keep(fn: (form: FormData) => unknown) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void fn(new FormData(e.currentTarget));
  };
}
