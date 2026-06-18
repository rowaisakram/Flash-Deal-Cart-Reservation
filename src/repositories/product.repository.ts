import { PoolClient } from 'pg';
import { pool } from '../config/db';
import { Product } from '../models/product.model';

function rowToProduct(row: any): Product {
  return {
    id: row.id,
    name: row.name,
    totalStock: row.total_stock,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createProduct(name: string, totalStock: number): Promise<Product> {
  const { rows } = await pool.query(
    `INSERT INTO products (name, total_stock) VALUES ($1, $2) RETURNING *`,
    [name, totalStock],
  );
  return rowToProduct(rows[0]);
}

export async function getProductById(id: string): Promise<Product | null> {
  const { rows } = await pool.query(`SELECT * FROM products WHERE id = $1`, [id]);
  return rows[0] ? rowToProduct(rows[0]) : null;
}

// Batch fetch for multi-SKU reserve: one query instead of N round trips.
export async function getProductsByIds(ids: string[]): Promise<Product[]> {
  const { rows } = await pool.query(`SELECT * FROM products WHERE id = ANY($1)`, [ids]);
  return rows.map(rowToProduct);
}

// Atomic guard: only decrements if enough stock remains. Run inside a
// transaction client passed in by the caller.
export async function decrementStockAtomic(
  client: PoolClient,
  id: string,
  qty: number,
): Promise<Product | null> {
  const { rows } = await client.query(
    `UPDATE products SET total_stock = total_stock - $2, updated_at = now()
     WHERE id = $1 AND total_stock >= $2
     RETURNING *`,
    [id, qty],
  );
  return rows[0] ? rowToProduct(rows[0]) : null;
}
