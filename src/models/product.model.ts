export interface Product {
  id: string;
  name: string;
  totalStock: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProductStatus {
  productId: string;
  totalStock: number;
  reservedStock: number;
  availableStock: number;
}
