import { z } from 'zod';

export const createProductSchema = z.object({
  body: z.object({
    name: z.string().min(1, 'name is required'),
    totalStock: z.number().int().nonnegative('totalStock must be >= 0'),
  }),
});

export const productStatusParamsSchema = z.object({
  params: z.object({
    id: z.string().uuid('id must be a valid UUID'),
  }),
});
