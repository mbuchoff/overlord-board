import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

// Join class names, letting a later Tailwind class override an earlier one.
export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// A text box, select or text area in shadcn/ui's look.
export const fieldClass = 'w-full min-w-0 rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30';

// A modal box (a <dialog>): centered, with a dimmed page behind it.
export const dialogClass = 'm-auto w-[min(440px,90vw)] rounded-xl border bg-popover p-5 text-popover-foreground shadow-xl backdrop:bg-black/40';
