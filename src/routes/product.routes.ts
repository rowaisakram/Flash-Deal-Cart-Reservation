import { Router } from 'express';
import * as productController from '../controllers/product.controller';
import { asyncHandler } from '../middleware/asyncHandler';
import { validate } from '../middleware/validate';
import { createProductSchema, productStatusParamsSchema } from '../validators/product.schema';

const router = Router();

router.post('/', validate(createProductSchema), asyncHandler(productController.createProduct));
router.get(
  '/:id/status',
  validate(productStatusParamsSchema),
  asyncHandler(productController.getProductStatus),
);

export default router;
