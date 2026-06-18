jest.mock('../../src/config/redis', () => ({
  redisClient: {},
  redisSubscriber: {},
}));
jest.mock('../../src/repositories/product.repository');
jest.mock('../../src/redis/reservationStore', () => ({
  getReservedCount: jest.fn(),
}));

import { NotFoundError } from '../../src/errors/AppError';
import * as productRepository from '../../src/repositories/product.repository';
import * as reservationStore from '../../src/redis/reservationStore';
import { getProductStatus } from '../../src/services/product.service';

const productRepoMock = productRepository as jest.Mocked<typeof productRepository>;
const storeMock = reservationStore as jest.Mocked<typeof reservationStore>;

describe('product.service getProductStatus', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('computes availableStock as totalStock minus reservedStock', async () => {
    productRepoMock.getProductById.mockResolvedValue({
      id: 'p1',
      name: 'Widget',
      totalStock: 10,
      createdAt: '',
      updatedAt: '',
    });
    storeMock.getReservedCount.mockResolvedValue(3);

    const status = await getProductStatus('p1');

    expect(status).toEqual({
      productId: 'p1',
      totalStock: 10,
      reservedStock: 3,
      availableStock: 7,
    });
  });

  it('throws NotFoundError when the product does not exist', async () => {
    productRepoMock.getProductById.mockResolvedValue(null);

    await expect(getProductStatus('missing')).rejects.toThrow(NotFoundError);
  });
});
