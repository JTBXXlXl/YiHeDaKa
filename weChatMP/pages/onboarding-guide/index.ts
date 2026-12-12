import { ROUTES } from '../../constants/routes';
import {
  CURRENT_GUIDE_VERSION,
  GUIDE_STEPS,
  helpCopy,
  helpService,
  mapHelpError,
  type GuideStep,
} from '../../services/help';

type MoodKind = 'lamp' | 'bloom' | 'verse';
type MoodTone = 'warm' | 'soft' | 'default';

interface StepMood {
  mood: MoodKind;
  tone: MoodTone;
  glyph: string;
  art: string;
}

/** 视觉氛围随步骤轮换；文案仍用 GUIDE_STEPS（PM 冻结） */
const STEP_MOODS: StepMood[] = [
  { mood: 'lamp', tone: 'warm', glyph: '迎', art: '/assets/icons/mood-lamp.svg' },
  { mood: 'bloom', tone: 'soft', glyph: '今', art: '/assets/icons/mood-bloom.svg' },
  { mood: 'verse', tone: 'default', glyph: '圈', art: '/assets/icons/mood-page.svg' },
  { mood: 'lamp', tone: 'warm', glyph: '打', art: '/assets/icons/mood-lamp.svg' },
  { mood: 'bloom', tone: 'soft', glyph: '助', art: '/assets/icons/mood-bloom.svg' },
];

function moodAt(index: number): StepMood {
  return STEP_MOODS[index] || STEP_MOODS[0];
}

Page({
  data: {
    steps: GUIDE_STEPS as GuideStep[],
    stepIndex: 0,
    current: GUIDE_STEPS[0] as GuideStep,
    isLast: false,
    saving: false,
    error: '',
    skipLabel: helpCopy.guideSkip as string,
    nextLabel: helpCopy.guideNext as string,
    doneLabel: helpCopy.guideDone as string,
    currentMood: 'lamp' as MoodKind,
    currentMoodTone: 'warm' as MoodTone,
    currentGlyph: '迎',
    currentArt: '/assets/icons/mood-lamp.svg',
  },

  onLoad() {
    this.syncStep(0);
  },

  syncStep(index: number) {
    const steps = this.data.steps;
    const safe = Math.max(0, Math.min(index, steps.length - 1));
    const mood = moodAt(safe);
    this.setData({
      stepIndex: safe,
      current: steps[safe],
      isLast: safe >= steps.length - 1,
      currentMood: mood.mood,
      currentMoodTone: mood.tone,
      currentGlyph: mood.glyph,
      currentArt: mood.art,
    });
  },

  onNext() {
    if (this.data.saving) return;
    if (!this.data.isLast) {
      this.syncStep(this.data.stepIndex + 1);
      return;
    }
    void this.finish('COMPLETED');
  },

  onSkip() {
    if (this.data.saving) return;
    void this.finish('DISMISSED');
  },

  async finish(status: 'COMPLETED' | 'DISMISSED') {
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
