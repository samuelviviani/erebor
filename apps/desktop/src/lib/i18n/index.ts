import { errorText } from "../api";
import { LOCALE } from "../locale";
import { useApp } from "../store";
import { en, type Key } from "./en";

export type { Key };

export { LOCALE };

export function translate(key: string, vars?: Record<string, string | number>) {
  let s = (en as Record<string, string>)[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

/** An error code from the backend as a sentence; unknown messages are shown verbatim. */
export function translateError(code: string) {
  const key = `err.${code}`;
  const s = translate(key);
  return s === key ? code : s;
}

/** A failed action, said in a toast. */
export function toastError(e: unknown) {
  useApp.getState().toast("error", translateError(errorText(e)));
}

export const useLocale = () => LOCALE;

const t = (key: Key | string, vars?: Record<string, string | number>) => translate(key, vars);
export const useT = () => t;
