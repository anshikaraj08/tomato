import { z } from 'zod';

// Postgres cannot store a null character, or half of a surrogate pair inside JSON.
export const userText = (max) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((text) => text.isWellFormed() && !text.includes('\0'), 'Contains invalid characters');
