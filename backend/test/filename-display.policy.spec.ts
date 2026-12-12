import { displayFilename } from '../src/modules/file/filename-display.policy';

describe('reviewed filename display', () => {
  const file = {
    originalName: '历史用户文件名.png',
    ownerId: 'owner',
    category: 'IMAGE',
    filenameWechatPassedAt: null as Date | null,
  };

  it('uses a fixed name for a non-owner when live review provenance is absent', () => {
    expect(displayFilename(file, 'reader', 'live')).toBe('图片附件');
  });

  it('keeps the original name for the owner', () => {
    expect(displayFilename(file, 'owner', 'live')).toBe(file.originalName);
  });

  it('shows a reviewed filename to an authorized non-owner', () => {
    expect(displayFilename({ ...file, filenameWechatPassedAt: new Date() }, 'reader', 'live')).toBe(
      file.originalName,
    );
  });

  it('does not change the filename in non-live modes', () => {
    expect(displayFilename(file, 'reader', 'off')).toBe(file.originalName);
    expect(displayFilename(file, 'reader', 'sandbox')).toBe(file.originalName);
  });

  it('hides an unreviewed name when configuration is unavailable', () => {
    expect(displayFilename(file, 'reader', undefined)).toBe('图片附件');
  });
});
