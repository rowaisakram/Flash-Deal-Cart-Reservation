jest.mock('../../src/config/redis', () => ({ redisClient: {} }));
jest.mock('../../src/redis/reservationStore', () => ({
  scanReservationKeys: jest.fn(),
  getExpiresAt: jest.fn(),
  releaseReservation: jest.fn(),
}));

import * as reservationStore from '../../src/redis/reservationStore';
import { runExpiryCleanup } from '../../src/jobs/expiryCleanup.job';

const storeMock = reservationStore as jest.Mocked<typeof reservationStore>;

describe('expiryCleanup.job runExpiryCleanup', () => {
  beforeEach(() => jest.clearAllMocks());

  it('releases reservations whose expiresAt has passed', async () => {
    storeMock.scanReservationKeys.mockResolvedValue(['reservation:res-1', 'reservation:res-2']);
    storeMock.getExpiresAt.mockImplementation(async (_client, reservationId: string) => {
      return reservationId === 'res-1'
        ? new Date(Date.now() - 1000).toISOString() // expired
        : new Date(Date.now() + 60_000).toISOString(); // not yet expired
    });
    storeMock.releaseReservation.mockResolvedValue(true);

    const released = await runExpiryCleanup({} as any);

    expect(released).toBe(1);
    expect(storeMock.releaseReservation).toHaveBeenCalledTimes(1);
    expect(storeMock.releaseReservation).toHaveBeenCalledWith(expect.anything(), 'res-1');
  });

  it('skips keys with no expiresAt field and counts only successful releases', async () => {
    storeMock.scanReservationKeys.mockResolvedValue(['reservation:res-1']);
    storeMock.getExpiresAt.mockResolvedValue(null);

    const released = await runExpiryCleanup({} as any);

    expect(released).toBe(0);
    expect(storeMock.releaseReservation).not.toHaveBeenCalled();
  });

  it('does not double-count when release is a no-op (already released by a racing caller)', async () => {
    storeMock.scanReservationKeys.mockResolvedValue(['reservation:res-1']);
    storeMock.getExpiresAt.mockResolvedValue(new Date(Date.now() - 1000).toISOString());
    storeMock.releaseReservation.mockResolvedValue(false);

    const released = await runExpiryCleanup({} as any);

    expect(released).toBe(0);
  });
});
