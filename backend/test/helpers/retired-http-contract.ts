import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { API_GLOBAL_PREFIX } from '../../src/common/http/api-paths';
import { isFullJestDatabase } from './isolated-test-target';

/** Exercise the real product module graph, rather than mounting retired controllers. */
export function retiredHttpContract(feature: string, routes: Array<[string, string]>) {
  describe(`${feature}: closed product HTTP surface`, () => {
    let app: INestApplication;
    let baseUrl: string;
    beforeAll(async () => {
      if (!isFullJestDatabase(new URL(process.env.DATABASE_URL ?? 'http://invalid')))
        throw new Error('Run scripts/full-jest-isolated.cjs for product HTTP isolation');
      const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
      app = module.createNestApplication({ logger: false });
      app.setGlobalPrefix(API_GLOBAL_PREFIX);
      await app.listen(0, '127.0.0.1');
      baseUrl = await app.getUrl();
    }, 30_000);
    afterAll(async () => {
      await app?.close();
    });
    it('serves the live health route through the same prefix', async () => {
      expect((await fetch(`${baseUrl}/api/v1/health/live`)).status).toBe(200);
    });
    it.each(routes)('rejects %s %s for anonymous and old-token clients', async (method, path) => {
      for (const bearer of [undefined, `Bearer retired-${randomUUID()}`]) {
        const response = await fetch(`${baseUrl}/api/v1/${path}`, {
          method,
          headers: { ...(bearer ? { Authorization: bearer } : {}) },
        });
        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
      }
    });
  });
}
