import {
  BOOK_CONTENT_TEXT_MAX,
  bookCopy,
  bookService,
  CreateBookInput,
  mapBookError,
  validateCoverLocalFile,
  validateCreateBookInput,
} from '../../services/books';
import { AppError } from '../../services/http';
import {
  buildChooseMessageExtensions,
  classifyUploadFile,
  formatBytes,
  uploadService,
} from '../../services/uploads';
import { putUploadObject, BinaryPutTask } from '../../utils/cos-put';
import { newIdempotencyKey } from '../../utils/idempotency';
import { compressForUpload } from '../../utils/media-compress';
import { newUuid } from '../../utils/uuid';

type ContentMode = 'none' | 'text' | 'file';
type ContentUploadStatus = '' | 'uploading' | 'uploaded' | 'failed';

const CONTENT_DOC_EXTS = ['pdf', 'txt', 'doc', 'docx'] as const;

Page({
  pendingKey: '',
  returnViaEvent: false,
  putTask: null as BinaryPutTask | null,
  contentSessionId: '',

  data: {
    title: '',
    author: '',
    isbn: '',
    coverPath: '',
    coverSizeBytes: 0,
    coverSizeLabel: '',
    contentMode: 'none' as ContentMode,
    contentText: '',
    contentTextMax: BOOK_CONTENT_TEXT_MAX,
    /** 圈子建书：走 POST /groups/:id/books/create */
    groupId: '',
    scopeHint: bookCopy.personalScopeHint as string,
    contentFileId: '',
    contentFileName: '',
    contentFileSizeLabel: '',
    contentUploadStatus: '' as ContentUploadStatus,
    contentUploadProgress: 0,
    contentUploadError: '',
    submitting: false,
    error: '',
    canSubmit: false,
  },

  onLoad(options: { return?: string; groupId?: string }) {
    this.returnViaEvent = options.return === 'event';
    const groupId = (options.groupId || '').trim();
    this.setData({
      groupId,
      scopeHint: groupId ? bookCopy.groupScopeHint : bookCopy.personalScopeHint,
    });
  },

  onUnload() {
    this.putTask?.abort();
    this.putTask = null;
    void this.cancelContentSession();
  },

  async cancelContentSession(sessionId?: string) {
    const id = String(sessionId ?? this.contentSessionId ?? '');
    if (sessionId === this.contentSessionId) this.contentSessionId = '';
    if (!id) return;
    try {
      await uploadService.cancel(id);
    } catch {
      // best-effort
    }
  },

  refreshCanSubmit() {
    const input = this.buildInput();
    const invalid = validateCreateBookInput(input);
    const fileBusy =
      this.data.contentMode === 'file' &&
      Boolean(this.data.contentFileName) &&
      this.data.contentUploadStatus !== 'uploaded';
    const fileMissing = this.data.contentMode === 'file' && !this.data.contentFileId;
    this.setData({
      canSubmit: !invalid && !fileBusy && !fileMissing && !this.data.submitting,
    });
  },

  buildInput(): CreateBookInput {
    const input: CreateBookInput = {
      title: this.data.title,
      author: this.data.author,
      isbn: this.data.isbn,
      coverFilePath: this.data.coverPath || undefined,
    };
    if (this.data.contentMode === 'text') {
      input.contentText = this.data.contentText;
    } else if (this.data.contentMode === 'file' && this.data.contentFileId) {
      input.contentFileId = this.data.contentFileId;
    }
    return input;
  },

  onTitle(event: WechatMiniprogram.Input) {
    this.pendingKey = '';
    this.setData({ title: event.detail.value, error: '' }, () => this.refreshCanSubmit());
  },

  onAuthor(event: WechatMiniprogram.Input) {
    this.pendingKey = '';
    this.setData({ author: event.detail.value, error: '' }, () => this.refreshCanSubmit());
  },

  onIsbn(event: WechatMiniprogram.Input) {
    this.pendingKey = '';
    this.setData({ isbn: event.detail.value, error: '' }, () => this.refreshCanSubmit());
  },

  chooseCover() {
    if (this.data.submitting) return;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (result) => {
        const file = result.tempFiles[0];
        if (!file) return;
        void this.applyCoverFile(file);
      },
    });
  },

  async applyCoverFile(file: WechatMiniprogram.MediaFile) {
    const raw = file.tempFilePath.split('/').pop() || `cover-${Date.now()}.jpg`;
    const name = COVER_NAME_FALLBACK(raw);
    wx.showLoading({ title: '压缩封面…', mask: true });
    try {
      const compressed = await compressForUpload({
        path: file.tempFilePath,
        sizeBytes: file.size,
        nameHint: name,
        category: 'IMAGE',
        scene: 'bookCover',
      });
      const coverName = compressed.nameHint || name;
      const invalid = validateCoverLocalFile({
        path: compressed.path,
        sizeBytes: compressed.sizeBytes,
        nameHint: coverName,
      });
      if (invalid) {
        wx.showToast({ title: invalid, icon: 'none' });
        return;
      }
      this.pendingKey = '';
      this.setData(
        {
          coverPath: compressed.path,
          coverSizeBytes: compressed.sizeBytes,
          coverSizeLabel: formatBytes(compressed.sizeBytes),
          error: '',
        },
        () => this.refreshCanSubmit(),
      );
    } finally {
      wx.hideLoading();
    }
  },

  clearCover() {
    if (this.data.submitting) return;
    this.pendingKey = '';
    this.setData(
      { coverPath: '', coverSizeBytes: 0, coverSizeLabel: '', error: '' },
      () => this.refreshCanSubmit(),
    );
  },

  onContentMode(event: WechatMiniprogram.TouchEvent) {
    const mode = (event.currentTarget.dataset.mode || 'none') as ContentMode;
    if (mode === this.data.contentMode) return;
    this.pendingKey = '';
    this.abortContentUpload();
    void this.cancelContentSession();
    this.setData(
      {
        contentMode: mode,
        contentText: mode === 'text' ? this.data.contentText : '',
        contentFileId: '',
        contentFileName: '',
        contentFileSizeLabel: '',
        contentUploadStatus: '',
        contentUploadProgress: 0,
        contentUploadError: '',
        error: '',
      },
      () => this.refreshCanSubmit(),
    );
  },

  onContentText(event: WechatMiniprogram.Input) {
    this.pendingKey = '';
    this.setData({ contentText: event.detail.value, error: '' }, () => this.refreshCanSubmit());
  },

  abortContentUpload() {
    this.putTask?.abort();
    this.putTask = null;
  },

  clearContentFile() {
    this.pendingKey = '';
    this.abortContentUpload();
    void this.cancelContentSession();
    this.setData(
      {
        contentFileId: '',
        contentFileName: '',
        contentFileSizeLabel: '',
        contentUploadStatus: '',
        contentUploadProgress: 0,
        contentUploadError: '',
        error: '',
      },
      () => this.refreshCanSubmit(),
    );
  },

  chooseContentImage() {
    if (this.data.submitting || this.data.contentMode !== 'file') return;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (result) => {
        const file = result.tempFiles[0];
        if (!file) return;
        const raw = file.tempFilePath.split('/').pop() || `image-${Date.now()}.jpg`;
        const name = /\.(jpe?g|png|webp)$/i.test(raw) ? raw : `${raw}.jpg`;
        void this.startContentUpload({ path: file.tempFilePath, name, size: file.size });
      },
    });
  },

  chooseContentDocument() {
    if (this.data.submitting || this.data.contentMode !== 'file') return;
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: buildChooseMessageExtensions(CONTENT_DOC_EXTS),
      success: (result) => {
        const file = result.tempFiles[0];
        if (!file) return;
        void this.startContentUpload({ path: file.path, name: file.name, size: file.size });
      },
    });
  },

  async startContentUpload(file: { path: string; name: string; size: number }) {
    const classified = classifyUploadFile(file.name);
    if (!classified) {
      wx.showToast({ title: '仅支持 PDF / TXT / DOC / DOCX / 图片', icon: 'none' });
      return;
    }
    if (classified.category === 'DOCUMENT') {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      if (!(CONTENT_DOC_EXTS as readonly string[]).includes(ext)) {
        wx.showToast({ title: '仅支持 PDF / TXT / DOC / DOCX / 图片', icon: 'none' });
        return;
      }
    } else if (classified.category !== 'IMAGE') {
      wx.showToast({ title: '仅支持 PDF / TXT / DOC / DOCX / 图片', icon: 'none' });
      return;
    }

    const compressed = await compressForUpload({
      path: file.path,
      sizeBytes: file.size,
      nameHint: file.name,
      category: classified.category,
      mimeType: classified.mimeType,
      scene: classified.category === 'IMAGE' ? 'bookContent' : 'document',
    });
    const uploadName = compressed.nameHint || file.name;
    const uploadClassified = classifyUploadFile(uploadName) || classified;

    this.pendingKey = '';
    this.abortContentUpload();
    void this.cancelContentSession();
    this.setData(
      {
        contentFileId: '',
        contentFileName: uploadName,
        contentFileSizeLabel: formatBytes(compressed.sizeBytes),
        contentUploadStatus: 'uploading',
        contentUploadProgress: 8,
        contentUploadError: '',
        error: '',
        canSubmit: false,
      },
      () => this.refreshCanSubmit(),
    );

    let sessionId = '';
    try {
      const key = await newIdempotencyKey('book-content');
      const batchId = await newUuid();
      // 书本 IMAGE/DOCUMENT 可不带 activityId；打卡附件仍须活动会话。
      const session = await uploadService.createSession(
        {
          batchId,
          category: uploadClassified.category,
          originalName: uploadName,
          mimeType: uploadClassified.mimeType,
          sizeBytes: compressed.sizeBytes,
        },
        key,
      );
      sessionId = session.id || '';
      this.contentSessionId = sessionId;
      if (!session.grant) throw new AppError('未返回上传凭证，请重试', 'UPLOAD_GRANT_INVALID');
      this.setData({ contentUploadProgress: 35 });
      const putTask = await putUploadObject({
        grant: session.grant,
        filePath: compressed.path,
        mimeType: uploadClassified.mimeType,
      });
      this.putTask = putTask;
      await putTask.promise;
      this.putTask = null;
      this.setData({ contentUploadProgress: 85 });
      const completed = await uploadService.complete(session.id);
      if (!completed.fileId) throw new AppError('上传完成但未返回文件 ID', 'UPLOAD_FILE_MISSING');
      this.contentSessionId = session.id;
      this.setData(
        {
          contentFileId: completed.fileId,
          contentUploadStatus: 'uploaded',
          contentUploadProgress: 100,
          contentUploadError: '',
        },
        () => this.refreshCanSubmit(),
      );
    } catch (error) {
      this.putTask = null;
      if (sessionId) void this.cancelContentSession(sessionId);
      if (error instanceof AppError && error.code === 'UPLOAD_CANCELED') {
        this.setData(
          {
            contentFileId: '',
            contentFileName: '',
            contentFileSizeLabel: '',
            contentUploadStatus: '',
            contentUploadProgress: 0,
            contentUploadError: '',
            error: '',
          },
          () => this.refreshCanSubmit(),
        );
        return;
      }
      this.setData(
        {
          contentFileId: '',
          contentUploadStatus: 'failed',
          contentUploadProgress: 0,
          contentUploadError: error instanceof AppError ? error.message : '上传失败，请重试',
        },
        () => this.refreshCanSubmit(),
      );
    }
  },

  async submit() {
    if (this.data.submitting) return;
    if (this.data.contentMode === 'file' && this.data.contentUploadStatus === 'uploading') {
      this.setData({ error: '请等待内容文件上传完成' });
      return;
    }
    const input: CreateBookInput = {
      title: this.data.title.trim(),
      author: this.data.author.trim() || undefined,
      isbn: this.data.isbn.trim() || undefined,
      coverFilePath: this.data.coverPath || undefined,
    };
    if (this.data.contentMode === 'text') {
      input.contentText = this.data.contentText.trim();
    } else if (this.data.contentMode === 'file') {
      if (!this.data.contentFileId) {
        this.setData({ error: '请先上传书本内容文件', canSubmit: false });
        return;
      }
      input.contentFileId = this.data.contentFileId;
    }
    const coverInvalid = validateCoverLocalFile({
      path: input.coverFilePath,
      sizeBytes: this.data.coverSizeBytes || undefined,
    });
    if (coverInvalid) {
      this.setData({ error: coverInvalid, canSubmit: false });
      return;
    }
    const invalid = validateCreateBookInput(input);
    if (invalid) {
      this.setData({ error: invalid, canSubmit: false });
      return;
    }
    this.setData({ submitting: true, error: '', canSubmit: false });
    try {
      if (!this.pendingKey) {
        this.pendingKey = await newIdempotencyKey(
          this.data.groupId ? 'book-group-create' : 'book-create',
        );
      }
      const book = this.data.groupId
        ? await bookService.createInGroup(this.data.groupId, input, this.pendingKey)
        : await bookService.create(input, this.pendingKey);
      this.pendingKey = '';
      // 内容文件已绑定书本：仅清本地 session，勿 cancel
      this.contentSessionId = '';
      wx.showToast({
        title: this.data.groupId ? bookCopy.createInGroupSuccess : bookCopy.createSuccess,
        icon: 'success',
      });
      if (this.returnViaEvent) {
        try {
          const channel = this.getOpenerEventChannel();
          channel?.emit?.('created', { book, autoShelved: Boolean(this.data.groupId) });
        } catch (_error) {
          // opener may be gone
        }
        setTimeout(() => wx.navigateBack(), 400);
        return;
      }
      setTimeout(() => wx.navigateBack(), 400);
    } catch (error) {
      const message = mapBookError(error);
      this.setData({ error: message });
      if (!(error instanceof AppError) || !/超时|网络/.test(message)) this.pendingKey = '';
    } finally {
      this.setData({ submitting: false });
      this.refreshCanSubmit();
    }
  },
});

function COVER_NAME_FALLBACK(raw: string): string {
  return /\.(png|jpe?g|webp)$/i.test(raw) ? raw : `${raw}.jpg`;
}
