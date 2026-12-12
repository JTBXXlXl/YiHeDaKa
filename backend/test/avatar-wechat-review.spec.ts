import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AvatarUrlPresenter } from '../src/modules/file/avatar-url.presenter';
import { StorageGateway } from '../src/modules/file/storage.gateway';

describe('public avatar in live safety mode', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const file = {
    id,
    objectKey: 'sealed/avatar.png',
    etag: 'etag-1',
    mimeType: 'image/png',
    wechatReview: null,
  };

  function setup(
    review: typeof file.wechatReview | { state: string; objectKey: string; etag: string },
  ) {
    const accessUrl = jest.fn().mockReturnValue({ url: 'https://example.test/avatar' });
    const findMany = jest.fn().mockResolvedValue([{ ...file, wechatReview: review }]);
    const presenter = new AvatarUrlPresenter(
      { file: { findMany } } as unknown as PrismaService,
      { accessUrl } as unknown as StorageGateway,
      { get: () => 'live' } as unknown as ConfigService<EnvironmentVariables, true>,
    );
    return { presenter, accessUrl };
  }

  it('hides a legacy manually passed avatar', async () => {
    const { presenter, accessUrl } = setup(null);
    await expect(presenter.present(id)).resolves.toBeNull();
    expect(accessUrl).not.toHaveBeenCalled();
  });

  it('hides a passed review for a previous object version', async () => {
    const { presenter, accessUrl } = setup({
      state: 'PASSED',
      objectKey: 'old/avatar.png',
      etag: 'etag-1',
    });
    await expect(presenter.present(id)).resolves.toBeNull();
    expect(accessUrl).not.toHaveBeenCalled();
  });

  it('signs an avatar with a matching WeChat pass', async () => {
    const { presenter, accessUrl } = setup({
      state: 'PASSED',
      objectKey: file.objectKey,
      etag: file.etag,
    });
    await expect(presenter.present(id)).resolves.toBe('https://example.test/avatar');
    expect(accessUrl).toHaveBeenCalledTimes(1);
  });
});
