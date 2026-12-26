import { OutboxStatus } from '@prisma/client';
import { OutboxRelayService } from '../src/infrastructure/outbox/outbox-relay.service';

describe('OutboxRelayService', () => {
  const claimedEvent = {
    id: '39dd9a61-8a26-4b4b-b32a-6d1f96de86f7',
    aggregate_type: 'System',
    aggregate_id: '11dd9a61-8a26-4b4b-b32a-6d1f96de86f7',
    event_type: 'System.NoopRequested',
    version: 1,
    payload: {},
    request_id: 'req-test',
    retry_count: 2,
    created_at: new Date('2026-11-13T00:00:00.000Z'),
  };

  it('marks a publish failure as dead letter when attempts are exhausted', async () => {
    const update = jest.fn((args: unknown): Promise<void> => {
      void args;
      return Promise.resolve();
    });
    const updateMany = jest.fn().mockImplementation((args: unknown) => {
      void update(args);
      return Promise.resolve({ count: 1 });
    });
    const prisma = { outboxEvent: { updateMany } };
    const config = { get: jest.fn().mockReturnValue(3) };
    const queue = {
      getJob: jest.fn().mockResolvedValue(null),
      add: jest.fn().mockRejectedValue(new Error('redis unavailable')),
    };
    const relay = new OutboxRelayService(prisma as never, config as never, queue as never);

    await (relay as unknown as { publish(event: typeof claimedEvent): Promise<void> }).publish(
      claimedEvent,
    );

    const updateCall = update.mock.calls[0]?.[0] as
      | {
          where: { id: string };
          data: { status: OutboxStatus; retryCount: number; lockedAt: Date | null };
        }
      | undefined;
    expect(updateCall?.where.id).toBe(claimedEvent.id);
    expect(updateCall?.data.status).toBe(OutboxStatus.DEAD_LETTER);
    expect(updateCall?.data.retryCount).toBe(3);
    expect(updateCall?.data.lockedAt).toBeNull();
  });

  it('recovers an exhausted consumer job as a dead letter after a lost callback', async () => {
    const update = jest.fn((_args: unknown): Promise<void> => {
      void _args;
      return Promise.resolve();
    });
    const updateMany = jest.fn().mockImplementation((args: unknown) => {
      void update(args);
      return Promise.resolve({ count: 1 });
    });
    const prisma = { outboxEvent: { updateMany } };
    const config = { get: jest.fn().mockReturnValue(3) };
    const queue = {
      getJob: jest
        .fn()
        .mockResolvedValue({ getState: jest.fn().mockResolvedValue('failed'), attemptsMade: 3 }),
      add: jest.fn(),
    };
    const relay = new OutboxRelayService(prisma as never, config as never, queue as never);
    await (relay as unknown as { publish(event: typeof claimedEvent): Promise<void> }).publish(
      claimedEvent,
    );
    const recovered = update.mock.calls[0]?.[0] as {
      data: { status: OutboxStatus; lockedAt: Date | null };
    };
    expect(recovered.data.status).toBe(OutboxStatus.DEAD_LETTER);
    expect(recovered.data.lockedAt).toBeNull();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('repairs a completed job with a committed consumer receipt', async () => {
    const update = jest.fn((_args: unknown): Promise<void> => {
      void _args;
      return Promise.resolve();
    });
    const prisma = {
      outboxEvent: { update },
      processedEvent: { findUnique: jest.fn().mockResolvedValue({ eventId: claimedEvent.id }) },
    };
    const queue = {
      getJob: jest.fn().mockResolvedValue({ getState: jest.fn().mockResolvedValue('completed') }),
      add: jest.fn(),
    };
    const relay = new OutboxRelayService(
      prisma as never,
      { get: jest.fn().mockReturnValue(3) } as never,
      queue as never,
    );
    await (relay as unknown as { publish(event: typeof claimedEvent): Promise<void> }).publish(
      claimedEvent,
    );
    const recovered = update.mock.calls[0]?.[0] as {
      data: { status: OutboxStatus; lockedAt: Date | null };
    };
    expect(recovered.data.status).toBe(OutboxStatus.PUBLISHED);
    expect(recovered.data.lockedAt).toBeNull();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('uses bounded exponential retry delays', () => {
    const relay = new OutboxRelayService({} as never, {} as never, {} as never);
    const retryDelayMs = (
      relay as unknown as { retryDelayMs(retryCount: number): number }
    ).retryDelayMs.bind(relay);

    expect(retryDelayMs(1)).toBe(1_000);
    expect(retryDelayMs(5)).toBe(16_000);
    expect(retryDelayMs(20)).toBe(60_000);
  });
});
