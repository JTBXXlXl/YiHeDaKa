import { groupService, normalizeGroupTags, validateGroup } from '../../services/groups';
import { newIdempotencyKey } from '../../utils/idempotency';
import { ROUTES } from '../../constants/routes';
import { AppError } from '../../services/http';
import { COVER_PLACEHOLDER, formatBytes, uploadProfileImage } from '../../services/profile-media';

Page({
  data: {
    name: '',
    description: '',
    tagsText: '',
    showMemberList: false,
    submitting: false,
    uploading: false,
    error: '',
    coverLocalPath: '',
    coverSizeBytes: 0,
    coverSizeLabel: '',
    coverPreview: COVER_PLACEHOLDER,
    policyOptions: [
      { label: '申请审核', value: 'APPROVAL' },
      { label: '直接加入', value: 'DIRECT' },
    ],
    policyIndex: 1,
  },
  pendingKey: '',
  /** 规避受控 input 与 setData 不同步：提交时优先用最近一次 input 值 */
  nameDraft: '',
  descriptionDraft: '',
  tagsDraft: '',

  onLoad() {
  },

  nameInput(event: WechatMiniprogram.Input) {
    this.nameDraft = event.detail.value;
    this.setData({ name: event.detail.value, error: '' });
    this.pendingKey = '';
  },
  descriptionInput(event: WechatMiniprogram.TextareaInput) {
    this.descriptionDraft = event.detail.value;
    this.setData({ description: event.detail.value, error: '' });
    this.pendingKey = '';
  },
  tagsInput(event: WechatMiniprogram.Input) {
    this.tagsDraft = event.detail.value;
    this.setData({ tagsText: event.detail.value, error: '' });
    this.pendingKey = '';
  },
  policyTap(event: WechatMiniprogram.TouchEvent) {
    const index = Number(event.currentTarget.dataset.index);
    if (Number.isNaN(index)) return;
    this.setData({ policyIndex: index });
    this.pendingKey = '';
  },
  memberListChange(event: WechatMiniprogram.SwitchChange) {
    this.setData({ showMemberList: event.detail.value });
    this.pendingKey = '';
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
        this.pendingKey = '';
        this.setData({
          coverLocalPath: file.tempFilePath,
          coverPreview: file.tempFilePath,
          coverSizeBytes: file.size || 0,
          coverSizeLabel: formatBytes(file.size || 0),
          error: '',
        });
      },
    });
  },
  clearCover() {
    this.pendingKey = '';
    this.setData({
      coverLocalPath: '',
      coverPreview: COVER_PLACEHOLDER,
      coverSizeBytes: 0,
      coverSizeLabel: '',
    });
  },
  async submit() {
    if (this.data.submitting || this.data.uploading) return;
    const name = (this.nameDraft || this.data.name).trim();
    const description = (this.descriptionDraft || this.data.description).trim();
    const tagsText = this.tagsDraft || this.data.tagsText;
    const tags = normalizeGroupTags(tagsText.split(/[\s,，、]+/));
    const input = {
      name,
      description,
      showMemberList: this.data.showMemberList,
      visibility: 'DISCOVERABLE' as const,
      joinPolicy: this.data.policyOptions[this.data.policyIndex].value as 'DIRECT' | 'APPROVAL',
      tags,
    };
    const error = validateGroup(input);
    if (error) {
      this.setData({ name, description, tagsText, error });
      return;
    }
    this.setData({ name, description, tagsText });
    this.setData({ submitting: true, error: '' });
    try {
      let coverFileId: string | undefined;
      if (this.data.coverLocalPath) {
        this.setData({ uploading: true });
        const uploaded = await uploadProfileImage({
          path: this.data.coverLocalPath,
          sizeBytes: this.data.coverSizeBytes || 1,
          nameHint: this.data.coverLocalPath.split('/').pop(),
          scene: 'cover',
        });
        coverFileId = uploaded.fileId;
        this.setData({ uploading: false });
      }
      if (!this.pendingKey) this.pendingKey = await newIdempotencyKey();
      const group = await groupService.create(
        { ...input, ...(coverFileId ? { coverFileId } : {}) },
        this.pendingKey,
      );
      this.pendingKey = '';
      wx.redirectTo({ url: `${ROUTES.groupDetail}?id=${encodeURIComponent(group.id)}` });
    } catch (failure) {
      const message = failure instanceof AppError ? failure.message : '创建失败，请检查网络后重试';
      this.setData({ error: message });
    } finally {
      this.setData({ submitting: false, uploading: false });
    }
  },
});
