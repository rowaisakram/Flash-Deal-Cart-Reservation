import { Request, Response } from 'express';
import * as cartService from '../services/cart.service';

export async function reserveCart(req: Request, res: Response): Promise<void> {
  const { userId, items } = req.body;
  const result = await cartService.reserveCart(userId, items);
  res.status(201).json(result);
}

export async function checkoutCart(req: Request, res: Response): Promise<void> {
  const { reservationId, userId } = req.body;
  const order = await cartService.checkoutCart(reservationId, userId);
  res.status(200).json(order);
}

export async function cancelCart(req: Request, res: Response): Promise<void> {
  const { reservationId, userId } = req.body;
  await cartService.cancelCart(reservationId, userId);
  res.status(200).json({ cancelled: true, reservationId });
}
