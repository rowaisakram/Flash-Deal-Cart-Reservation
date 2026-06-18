import { z } from 'zod';

export const reserveCartSchema = z.object({
  body: z.object({
    userId: z.string().min(1, 'userId is required'),
    items: z
      .array(
        z.object({
          productId: z.string().uuid('productId must be a valid UUID'),
          qty: z.number().int().positive('qty must be > 0'),
        }),
      )
      .min(1, 'items must contain at least one entry'),
  }),
});

export const cartActionSchema = z.object({
  body: z.object({
    reservationId: z.string().uuid('reservationId must be a valid UUID'),
    userId: z.string().min(1, 'userId is required'),
  }),
});
