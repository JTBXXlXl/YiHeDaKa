import { ActivityRules, defaultRules, validateActivity } from '../../services/activities';
import { AppError } from '../../services/http';
import {
  CreateTemplateInput,
  TemplateCategory,
  TemplateScope,
  defaultTemplateRules,
  templateService,
  validateTemplateInput,
} from '../../services/templates';
import { newIdempotencyKey } from '../../utils/idempotency';
import { ROUTES } from '../../constants/routes';

Page({
  pendingKey: '',
  categories: [] as TemplateCategory[],
  existingRules: null as ActivityRules | null,
  data: {
    editingId: '',
    loading: false,
    editReady: false,
    scopeLabels: ['个人模板', '圈子模板'],
    scopeIndex: 0,
    typeLabels: ['学习打卡', '一键签到'],
    typeIndex: 0,
    categoryLabels: [] as string[],
    categoryIndex: 0,
    name: '',
    description: '',
    titleTemplate: '',
    groupId: '',
    timezone: 'Asia/Shanghai',
    frequencyLabels: ['每日', '每周', '自定义日期'],
    frequencyIndex: 0,
    weekdaysText: '',
    customDatesText: '',
    dailyStartTime: '',
    dailyEndTime: '',
    limitText: '1',
    textEnabled: true,
    imageEnabled: false,
    fileEnabled: false,
    minimumText: '1',
    allowViewOthers: false,
    submitting: false,
    error: '',
  },

  onLoad(options: { id?: string }) {
    void this.loadCategories().then(() => {
      if (!options.id) return;
      this.setData({ editingId: options.id, loading: true });
      void this.loadTemplate(options.id);
    });
  },

  async loadCategories() {
    try {
      const result = await templateService.categories();
      this.categories = result.items || [];
      this.setData({ categoryLabels: this.categories.map((item) => item.name) });
    } catch (error) {
      this.setData({ error: error instanceof AppError ? error.message : '分类加载失败' });
    }
  },

  async loadTemplate(id: string) {
    this.setData({ loading: true, error: '', editReady: false });
    try {
      const template = await templateService.get(id);
      if (template.scope === 'OFFICIAL' || template.status !== 'ACTIVE') {
        this.setData({ error: '当前模板不可编辑' });
        return;
      }
      const rules = template.ruleSnapshot?.rules || defaultTemplateRules(template.activityType);
      this.existingRules = rules;
      const categoryIndex = Math.max(0, this.categories.findIndex((item) => item.id === template.categoryId));
      this.setData({
        editReady: true,
        scopeIndex: template.scope === 'GROUP' ? 1 : 0,
        typeIndex: template.activityType === 'CHECKIN' ? 0 : 1,
        categoryIndex,
        name: template.name,
        description: template.description || '',
        titleTemplate: template.titleTemplate,
        groupId: template.groupId || '',
        timezone: template.ruleSnapshot?.timezone || 'Asia/Shanghai',
        frequencyIndex: Math.max(
          0,
          (['DAILY', 'WEEKLY', 'CUSTOM'] as readonly string[]).indexOf(rules.frequencyType),
        ),
        weekdaysText: (rules.weekdays || []).join(','),
        customDatesText: (rules.customDates || []).join(','),
        dailyStartTime: rules.dailyStartTime || '',
        dailyEndTime: rules.dailyEndTime || '',
        limitText: String(rules.dailySubmissionLimit),
        minimumText: String(rules.contentRule.minimumContentTypes),
        textEnabled: rules.contentRule.text.enabled,
        imageEnabled: rules.contentRule.image.enabled,
        fileEnabled: rules.contentRule.file.enabled,
        allowViewOthers: rules.allowViewOthers,
      });
    } catch (error) {
      this.setData({ error: error instanceof AppError ? error.message : '模板加载失败，请重试' });
    } finally {
      this.setData({ loading: false });
    }
  },

  retryLoad() { if (this.data.editingId) void this.loadTemplate(this.data.editingId); },
  scopeChange(event: WechatMiniprogram.PickerChange) { this.setData({ scopeIndex: Number(event.detail.value) }); this.pendingKey = ''; },
  categoryChange(event: WechatMiniprogram.PickerChange) { this.setData({ categoryIndex: Number(event.detail.value) }); this.pendingKey = ''; },
  typeChange(event: WechatMiniprogram.PickerChange) {
    const typeIndex = Number(event.detail.value);
    const type = typeIndex === 0 ? 'CHECKIN' : 'SIGNIN';
    const rules = defaultRules(type);
    this.existingRules = null;
    this.setData({
      typeIndex,
      textEnabled: rules.contentRule.text.enabled,
      imageEnabled: rules.contentRule.image.enabled,
      fileEnabled: rules.contentRule.file.enabled,
      minimumText: String(rules.contentRule.minimumContentTypes),
      limitText: String(rules.dailySubmissionLimit),
    });
    this.pendingKey = '';
  },
  nameInput(event: WechatMiniprogram.Input) { this.setData({ name: event.detail.value }); this.pendingKey = ''; },
  descriptionInput(event: WechatMiniprogram.TextareaInput) { this.setData({ description: event.detail.value }); this.pendingKey = ''; },
  titleTemplateInput(event: WechatMiniprogram.Input) { this.setData({ titleTemplate: event.detail.value }); this.pendingKey = ''; },
  groupInput(event: WechatMiniprogram.Input) { this.setData({ groupId: event.detail.value }); this.pendingKey = ''; },
  timezoneInput(event: WechatMiniprogram.Input) { this.setData({ timezone: event.detail.value }); this.pendingKey = ''; },
  frequencyChange(event: WechatMiniprogram.PickerChange) { this.setData({ frequencyIndex: Number(event.detail.value) }); this.pendingKey = ''; },
  weekdaysInput(event: WechatMiniprogram.Input) { this.setData({ weekdaysText: event.detail.value }); this.pendingKey = ''; },
  customDatesInput(event: WechatMiniprogram.Input) { this.setData({ customDatesText: event.detail.value }); this.pendingKey = ''; },
  dailyStartInput(event: WechatMiniprogram.Input) { this.setData({ dailyStartTime: event.detail.value }); this.pendingKey = ''; },
  dailyEndInput(event: WechatMiniprogram.Input) { this.setData({ dailyEndTime: event.detail.value }); this.pendingKey = ''; },
  limitInput(event: WechatMiniprogram.Input) { this.setData({ limitText: event.detail.value }); this.pendingKey = ''; },
  minimumInput(event: WechatMiniprogram.Input) { this.setData({ minimumText: event.detail.value }); this.pendingKey = ''; },
  onContentTypesChange(event: WechatMiniprogram.CheckboxGroupChange) {
    const values = (event.detail.value || []) as string[];
    this.setData({
      textEnabled: values.includes('text'),
      imageEnabled: values.includes('image'),
      fileEnabled: values.includes('file'),
    });
    this.pendingKey = '';
  },

  onPrivacyChange(event: WechatMiniprogram.CheckboxGroupChange) {
    const values = (event.detail.value || []) as string[];
    this.setData({ allowViewOthers: values.includes('allowViewOthers') });
    this.pendingKey = '';
  },

  buildRules(type: 'CHECKIN' | 'SIGNIN'): ActivityRules {
    const rules = this.existingRules
      ? JSON.parse(JSON.stringify(this.existingRules)) as ActivityRules
      : defaultTemplateRules(type);
    rules.frequencyType = (['DAILY', 'WEEKLY', 'CUSTOM'] as const)[this.data.frequencyIndex];
    delete rules.weekdays;
    delete rules.customDates;
    delete rules.dailyStartTime;
    delete rules.dailyEndTime;
    if (rules.frequencyType === 'WEEKLY') {
      rules.weekdays = this.data.weekdaysText.split(',').map((item) => Number(item.trim())).filter((item) => !Number.isNaN(item));
    }
    if (rules.frequencyType === 'CUSTOM') {
      rules.customDates = this.data.customDatesText.split(',').map((item) => item.trim()).filter(Boolean);
    }
    if (this.data.dailyStartTime) rules.dailyStartTime = this.data.dailyStartTime;
    if (this.data.dailyEndTime) rules.dailyEndTime = this.data.dailyEndTime;
    rules.allowViewOthers = this.data.allowViewOthers;
    if (type === 'CHECKIN') {
      rules.dailySubmissionLimit = Number(this.data.limitText);
      rules.contentRule.text.enabled = this.data.textEnabled;
      rules.contentRule.image.enabled = this.data.imageEnabled;
      rules.contentRule.file.enabled = this.data.fileEnabled;
      rules.contentRule.minimumContentTypes = Number(this.data.minimumText);
    } else {
      rules.dailySubmissionLimit = 1;
      rules.contentRule = defaultRules('SIGNIN').contentRule;
    }
    return rules;
  },

  async submit() {
    if (this.data.submitting || this.data.loading || (this.data.editingId && !this.data.editReady)) return;
    if (!this.categories.length) {
      this.setData({ error: '暂无可用分类，请稍后重试' });
      return;
    }
    const scope: TemplateScope = this.data.scopeIndex === 1 ? 'GROUP' : 'PERSONAL';
    const type = this.data.typeIndex === 0 ? 'CHECKIN' : 'SIGNIN';
    const category = this.categories[this.data.categoryIndex];
    const rules = this.buildRules(type);
    const input: CreateTemplateInput = {
      scope,
      categoryId: category.id,
      activityType: type,
      name: this.data.name.trim(),
      description: this.data.description.trim() || undefined,
      titleTemplate: this.data.titleTemplate.trim(),
      timezone: this.data.timezone.trim() || 'Asia/Shanghai',
      rules,
    };
    if (scope === 'GROUP') input.groupId = this.data.groupId.trim();
    const templateError = validateTemplateInput(input);
    if (templateError) { this.setData({ error: templateError }); return; }
    const ruleError = validateActivity({
      type,
      title: input.titleTemplate,
      description: input.description,
      timezone: input.timezone || 'Asia/Shanghai',
      startAt: new Date().toISOString(),
      rules,
    });
    if (ruleError) { this.setData({ error: ruleError }); return; }

    this.setData({ submitting: true, error: '' });
    try {
      let result;
      if (this.data.editingId) {
        const { scope: _scope, groupId: _groupId, activityType: _activityType, ...update } = input;
        void _scope; void _groupId; void _activityType;
        result = await templateService.update(this.data.editingId, update);
      } else {
        if (!this.pendingKey) this.pendingKey = await newIdempotencyKey('template-create');
        result = await templateService.create(input, this.pendingKey);
      }
      this.pendingKey = '';
      wx.redirectTo({ url: `${ROUTES.templateDetail}?id=${encodeURIComponent(result.id)}` });
    } catch (error) {
      this.setData({ error: error instanceof AppError ? error.message : '保存失败，请重试' });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
