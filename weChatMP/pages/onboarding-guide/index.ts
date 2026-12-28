import { finishTour, TOUR_STEPS, TOUR_TOTAL } from '../../utils/onboarding';
import { ROUTES } from '../../constants/routes';
import {
  CURRENT_GUIDE_VERSION,
  GUIDE_STEPS,
  helpCopy,
  helpService,
  mapHelpError,
} from '../../services/help';

const exercises = [
  { label: '欢迎', action: '开始练习', options: [] },
  { label: '加入圈子', action: '加入圈子', options: [] },
  { label: '添加计划', action: '添加并发布计划', options: ['晨读七天', '睡前阅读'] },
  { label: '创建活动', action: '创建并发布活动', options: ['10 分钟', '20 分钟', '30 分钟'] },
  { label: '提交打卡', action: '提交打卡', options: ['今天读完了第一章。', '记下了一句喜欢的话。'] },
];

Page({
  data: {
    steps: GUIDE_STEPS,
    stepIndex: 0,
    current: GUIDE_STEPS[0],
    exercises,
    choices: [0, 0, 0, 0, 0],
    practice: false,
    visitor: false,
    offset: TOUR_STEPS.length,
    total: TOUR_TOTAL,
    completed: false,
    saving: false,
    error: '',
    skipLabel: helpCopy.guideSkip,
  },

  onLoad(query: { practice?: string; visitor?: string } = {}) {
    const visitor = query.visitor === '1';
    this.setData({ visitor, practice: visitor || query.practice === '1' });
    if (visitor) this.syncStep(1);
  },

  selectOption(event: WechatMiniprogram.TouchEvent) {
    const { stepIndex, choices, completed, saving } = this.data;
    const index = Number(event.currentTarget.dataset.index);
    if (completed || saving || !exercises[stepIndex].options[index]) return;
    const next = choices.slice();
    next[stepIndex] = index;
    this.setData({ choices: next });
  },

  syncStep(stepIndex: number, completed = false) {
    this.setData({ stepIndex, current: GUIDE_STEPS[stepIndex], completed, error: '' });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },

  onPrevious() {
    const { saving, stepIndex, completed } = this.data;
    if (saving || !stepIndex) return;
    if (this.data.visitor && stepIndex === 1) return void wx.navigateBack();
    this.syncStep(completed ? stepIndex : stepIndex - 1);
  },

  onNext() {
    const { saving, stepIndex, completed } = this.data;
    if (saving) return;
    if (completed) return void this.finish('COMPLETED');
    if (stepIndex === GUIDE_STEPS.length - 1) this.syncStep(stepIndex, true);
    else this.syncStep(stepIndex + 1);
  },

  onSkip() {
    if (!this.data.saving) void this.finish('DISMISSED');
  },

  async finish(status: 'COMPLETED' | 'DISMISSED') {
    if (this.data.visitor) finishTour(status);
    if (this.data.practice) {
      wx.navigateBack({ fail: () => wx.redirectTo({ url: ROUTES.help }) });
      return;
    }
    this.setData({ saving: true, error: '' });
    try {
      await helpService.putGuide(status, CURRENT_GUIDE_VERSION);
      this.setData({ saving: false });
      if (status === 'COMPLETED') {
        wx.redirectTo({ url: ROUTES.help });
        return;
      }
      wx.navigateBack({
        fail: () => wx.switchTab({ url: ROUTES.circles }),
      });
    } catch (error) {
      this.setData({ saving: false, error: mapHelpError(error) });
    }
  },
});
