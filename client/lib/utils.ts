/**
 * shadcn-style cn() helper — for a future React sub-app only.
 * Live Cursor Agents uses plain CSS (components/ui/tailwind-css-background-snippet.css).
 */
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
