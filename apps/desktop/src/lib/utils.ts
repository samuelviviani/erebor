import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const IS_MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.userAgent);

/** shadcn's class joiner: later classes win over conflicting earlier ones. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
