import { redisClient } from '../config/redis';
import { NotFoundError } from '../errors/AppError';
import { Product, ProductStatus } from '../models/product.model';
import * as productRepository from '../repositories/product.repository';
import { getReservedCount } from '../redis/reservationStore';

export async function createProduct(name: string, totalStock: number): Promise<Product> {
  return productRepository.createProduct(name, totalStock);
}

export async function getProductStatus(productId: string): Promise<ProductStatus> {
  const product = await productRepository.getProductById(productId);
  if (!product) {
    throw new NotFoundError(`Product ${productId} not found`);
  }

  const reservedStock = await getReservedCount(redisClient, productId);
  const availableStock = Math.max(product.totalStock - reservedStock, 0);

  return {
    productId,
    totalStock: product.totalStock,
    reservedStock,
    availableStock,
  };
}
