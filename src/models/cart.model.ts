export interface CartItemRequest {
  productId: string;
  qty: number;
}

export interface ReserveCartRequest {
  userId: string;
  items: CartItemRequest[];
}

export interface ReserveCartResponse {
  reservationId: string;
  items: CartItemRequest[];
  expiresAt: string;
}

export interface CartActionRequest {
  reservationId: string;
  userId: string;
}

export interface OrderRecord {
  orderId: string;
  items: { productId: string; qty: number }[];
}
