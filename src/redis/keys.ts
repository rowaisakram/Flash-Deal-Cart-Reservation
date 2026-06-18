// Two key patterns total:
//   product:{productId}:reserved  -> counter of currently-held quantity
//   reservation:{reservationId}   -> hash for one whole cart (all SKUs)

export function reservedCounterKey(productId: string): string {
  return `product:${productId}:reserved`;
}

export function reservationKey(reservationId: string): string {
  return `reservation:${reservationId}`;
}

export const RESERVATION_KEY_PATTERN = 'reservation:*';

export function reservationIdFromKey(key: string): string {
  return key.slice('reservation:'.length);
}
