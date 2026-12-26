import { showToast } from '../../utils/ui-overlay';
import { AppError } from '../../services/http';
import {
  canManageGroup,
  groupService,
  normalizeGroupTags,
  validateGroup,
  validateGroupTags,
  type Group,
} from '../../services/groups';
import {
  COVER_PLACEHOLDER,
  formatBytes,
  isCoverPlaceholder,
  resolvePreviewUrl,
  uploadProfileImage,
} from '../../services/profile-media';

function errorText(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'FORBIDDEN') return '当前角色无权修改圈子资料';
    if (error.code === 'RESOURCE_NOT_FOUND') return '圈子不存在或无权查看';
    if (error.code === 'VALIDATION_FAILED') return error.message || '资料校验未通过';
    return error.message;
  }
  return '保存失败，请检查网络后重试';
}

Page({
  data: {
    id: '',
    loading: true,
    submitting: false,
    uploading: false,
    error: '',
    name: '',
    description: '',
    descriptionLength: 0,
    tagsText: '',
    coverFileId: '' as string | null,
    coverUrl: COVER_PLACEHOLDER,
    coverLocalPath: '',
    coverSizeBytes: 0,
    coverSizeLabel: '',
    clearCover: false,
    hasCover: false,
  },

  onLoad(options: { id?: string }) {
    this.setData({ id: options.id || '' });
    void this.load();
  },

  async load() {
    if (!this.data.id) {
      this.setData({ loading: false, error: '缺少圈子 ID' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const group = await groupService.get(this.data.id);
      if (!canManageGroup(group)) {
        this.setData({ loading: false, error: '仅圈主可编辑资料' });
        return;
      }
      await this.applyGroup(group);
    } catch (error) {
      this.setData({ error: errorText(error) });
    } finally {
      this.setData({ loading: false });
    }
  },

  async applyGroup(group: Group) {
    const coverUrl = await resolvePreviewUrl(group.coverFileId);
    const description = group.description || '';
    this.setData({
      name: group.name || '',
      description,
      descriptionLength: description.length,
      tagsText: (group.tags || []).join(' '),
      coverFileId: group.coverFileId || null,
      coverUrl,
      coverLocalPath: '',
      coverSizeBytes: 0,
      coverSizeLabel: '',
      clearCover: false,
      hasCover: !isCoverPlaceholder(coverUrl),
    });
  },

  nameInput(event: WechatMiniprogram.Input) {
    this.setData({ name: event.detail.value, error: '' });
  },
  descriptionInput(event: WechatMiniprogram.TextareaInput) {
    const description = event.detail.value || '';
    this.setData({
      description,
      descriptionLength: description.length,
      error: '',
    });
  },
  tagsInput(event: WechatMiniprogram.Input) {
    this.setData({ tagsText: event.detail.value, error: '' });
  },

  chooseCover() {
    if (this.data.submitting || this.data.uploading) return;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (result) => {
        const file = result.tempFiles[0];
        if (!file) return;
        this.setData({
          coverLocalPath: file.tempFilePath,
          coverUrl: file.tempFilePath,
          coverSizeBytes: file.size || 0,
          coverSizeLabel: formatBytes(file.size || 0),
          clearCover: false,
          hasCover: true,
          error: '',
        });
      },
    });
  },

  removeCover() {
    if (this.data.submitting || this.data.uploading) return;
    this.setData({
      coverLocalPath: '',
      coverFileId: null,
      coverUrl: COVER_PLACEHOLDER,
      coverSizeBytes: 0,
      coverSizeLabel: '',
      clearCover: true,
      hasCover: false,
      error: '',
    });
  },

  parseTags(): string[] {
    return normalizeGroupTags(this.data.tagsText.split(/[\s,，、]+/));
  },

  async submit() {
    if (this.data.submitting || this.data.uploading) return;
    const tags = this.parseTags();
    const tagError = validateGroupTags(tags);
    if (tagError) {
      this.setData({ error: tagError });
      return;
    }
    const draft = {
      name: this.data.name.trim(),
      description: this.data.description.trim(),
      visibility: 'PRIVATE' as const,
      joinPolicy: 'APPROVAL' as const,
      showMemberList: false,
      tags,
    };
    const invalid = validateGroup(draft);
    if (invalid) {
      this.setData({ error: invalid });
      return;
    }

    this.setData({ submitting: true, error: '' });
    try {
      let coverFileId: string | null | undefined = this.data.coverFileId;
      if (this.data.coverLocalPath) {
        this.setData({ uploading: true });
        const uploaded = await uploadProfileImage({
          path: this.data.coverLocalPath,
          sizeBytes: this.data.coverSizeBytes || 1,
          nameHint: this.data.coverLocalPath.split('/').pop(),
          scene: 'cover',
        });
        coverFileId = uploaded.fileId;
        this.setData({ uploading: false, coverFileId });
      } else if (this.data.clearCover) {
        coverFileId = null;
      } else {
        coverFileId = undefined;
      }

      await groupService.update(this.data.id, {
        name: draft.name,
        description: draft.description,
        tags,
        ...(coverFileId !== undefined ? { coverFileId } : {}),
      });
      showToast({ title: '已保存', icon: 'success' });
      wx.navigateBack({ delta: 1 });
    } catch (error) {
      this.setData({ error: errorText(error), uploading: false });
    } finally {
      this.setData({ submitting: false, uploading: false });
    }
  },
});
