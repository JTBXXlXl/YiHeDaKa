import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { FileReviewMonitor } from '../src/modules/file/file-review-monitor';
import { WechatMediaReviewService } from '../src/modules/file/wechat-media-review.service';

describe('WeChat review backlog monitoring', () => {
  it('warns on review decisions while keeping files pending', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ pending: 2n, oldestAgeSeconds: 0 }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 0n }])
      .mockResolvedValueOnce([{ count: 2n }]);
    const db = {
      $queryRaw: query,
      $executeRaw: jest.fn().mockResolvedValue(0),
    } as unknown as PrismaService;
    const submit = jest.fn();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const monitor = new FileReviewMonitor(
        db,
        { submit } as unknown as WechatMediaReviewService,
        { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
      );
      await monitor.tick();
      expect(warn).toHaveBeenCalledWith({
        event: 'wechat_media_review_pending_decision',
        count: 2,
      });
      expect(submit).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('expires pending media older than 60 minutes and inserts delayed notices', async () => {
    const expiredId = '11111111-1111-4111-8111-111111111111';
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ pending: 1n, oldestAgeSeconds: 4000 }])
      .mockResolvedValueOnce([{ id: expiredId }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 0n }])
      .mockResolvedValueOnce([{ count: 0n }]);
    const execute = jest.fn().mockResolvedValue(1);
    const expire = jest.fn().mockResolvedValue(undefined);
    const submit = jest.fn();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const monitor = new FileReviewMonitor(
        { $queryRaw: query, $executeRaw: execute } as unknown as PrismaService,
        { expire, submit } as unknown as WechatMediaReviewService,
        { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
      );
      await monitor.tick();
      expect(expire).toHaveBeenCalledWith(expiredId);
      expect(submit).not.toHaveBeenCalled();
      expect(execute).toHaveBeenCalled();
      const delayedSql = (execute.mock.calls as unknown as [TemplateStringsArray][])[0][0].join('');
      expect(delayedSql).toContain('FILE_REVIEW_DELAYED');
      expect(delayedSql).toContain("INTERVAL '30 minutes'");
      expect(delayedSql).toContain("INTERVAL '60 minutes'");
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'file_review_backlog', oldestAgeSeconds: 4000 }),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('skips expire/delay/retry work when content safety mode is not live', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ pending: 3n, oldestAgeSeconds: 100 }]);
    const execute = jest.fn();
    const expire = jest.fn();
    const submit = jest.fn();
    const monitor = new FileReviewMonitor(
      { $queryRaw: query, $executeRaw: execute } as unknown as PrismaService,
      { expire, submit } as unknown as WechatMediaReviewService,
      { get: () => 'off' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    await monitor.tick();
    expect(query).toHaveBeenCalledTimes(1);
    expect(expire).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
});
