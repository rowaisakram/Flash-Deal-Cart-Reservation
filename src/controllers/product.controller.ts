import { Request, Response } from 'express';
import * as productService from '../services/product.service';

export async function createProduct(req: Request, res: Response): Promise<void> {
  const { name, totalStock } = req.body;
  const product = await productService.createProduct(name, totalStock);
  res.status(201).json(product);
}

export async function getProductStatus(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const status = await productService.getProductStatus(id);
  res.status(200).json(status);
}
