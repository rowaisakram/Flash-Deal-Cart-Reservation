import { Router } from 'express';
import * as cartController from '../controllers/cart.controller';
import { asyncHandler } from '../middleware/asyncHandler';
import { validate } from '../middleware/validate';
import { reservationRateLimiter } from '../middleware/rateLimiter';
import { cartActionSchema, reserveCartSchema } from '../validators/cart.schema';

const router = Router();

router.post(
  '/reserve',
  reservationRateLimiter,
  validate(reserveCartSchema),
  asyncHandler(cartController.reserveCart),
);
router.post(
  '/checkout',
  reservationRateLimiter,
  validate(cartActionSchema),
  asyncHandler(cartController.checkoutCart),
);
router.post('/cancel', validate(cartActionSchema), asyncHandler(cartController.cancelCart));

export default router;
