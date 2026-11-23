import { z } from 'zod';

// QA targets are web pages. Other schemes (javascript:, data:, chrome://,
// view-source:, ...) are refused so a prompt-injected page cannot steer the
// agent into the browser's internal pages.
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'file:']);

export const isQaUrl = (value: string): boolean => {
  try {
    return ALLOWED_PROTOCOLS.has(new URL(value).protocol);
  } catch {
    return false;
  }
};

export const qaUrl = (description: string) =>
  z
    .string()
    .min(1)
    .refine(isQaUrl, { message: 'Must be an absolute http://, https:// or file:// URL.' })
    .describe(description);
