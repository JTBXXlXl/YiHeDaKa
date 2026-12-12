import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { PrismaService } from '../src/database/prisma.service';
import { ApiExceptionFilter } from '../src/common/http/api-exception.filter';

describe('M1-BEB-02 slow query monitoring', () => {
  it('emits a traceable 5xx event without query parameters or exception stack', () => {
    const errors: unknown[] = [];
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation((message: unknown) => {
      errors.push(message);
    });
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const request = {
      requestId: 'req_observability_123',
      method: 'GET',
      originalUrl: '/api/v1/files?token=private-token',
    };
    const host = {
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
    };
    try {
      new ApiExceptionFilter().catch(new Error('Bearer secret-token'), host as never);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({
        event: 'http_request_failed',
        requestId: request.requestId,
        path: '/api/v1/files',
        status: 500,
        errorCode: 'INTERNAL_ERROR',
      });
      expect(JSON.stringify(errors[0])).not.toMatch(/private-token|secret-token|stack/);
      expect(response.status).toHaveBeenCalledWith(500);
    } finally {
      log.mockRestore();
    }
  });

  it('emits duration and target without SQL or parameters', async () => {
    const warnings: unknown[] = [];
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      warnings.push(message);
    });
    const config = { get: (key: string) => (key === 'SLOW_QUERY_THRESHOLD_MS' ? 1 : '') };
    const prisma = new PrismaService(config as never);
    try {
      await prisma.$connect();
      await prisma.$queryRaw`SELECT 1 FROM pg_sleep(0.02)`;
      const event = warnings.find(
        (entry): entry is Record<string, unknown> =>
          typeof entry === 'object' &&
          entry !== null &&
          'event' in entry &&
          entry.event === 'slow_database_query',
      );
      expect(event).toMatchObject({ event: 'slow_database_query' });
      expect(event?.durationMs).toEqual(expect.any(Number));
      expect(event).not.toHaveProperty('query');
      expect(event).not.toHaveProperty('params');
    } finally {
      await prisma.$disconnect();
      warn.mockRestore();
    }
  });
});
