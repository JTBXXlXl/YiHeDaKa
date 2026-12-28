import { getTheme } from '../utils/theme';
import { DEFAULT_THEME } from '../constants/themes';
import { readTour, subscribeTour } from '../utils/onboarding';

const tourSubscriptions = new WeakMap<object, () => void>();

type TabItem = {
  pagePath: string;
  text: string;
  iconPath: string;
  selectedIconPath: string;
};

const SIMPLE_TABS: TabItem[] = [
  {
    pagePath: '/pages/circles/index',
    text: '圈子',
    iconPath: '/assets/tab/group-v4-neutral.png',
    selectedIconPath: '/assets/tab/group-v4-selected.png',
  },
  {
    pagePath: '/pages/profile/index',
    text: '我的',
    iconPath: '/assets/tab/user-v4-neutral.png',
    selectedIconPath: '/assets/tab/user-v4-selected.png',
  },
];

function tabsForTheme(themeId: string, category: string): TabItem[] {
  if (themeId === 'peach-soda') {
    return [
      {
        pagePath: '/pages/circles/index',
        text: '汽水圈',
        iconPath: '/assets/tab/group-peach-soda-neutral.png',
        selectedIconPath: '/assets/tab/group-peach-soda-selected.png',
      },
      {
        pagePath: '/pages/profile/index',
        text: '我的',
        iconPath: '/assets/tab/user-peach-soda-neutral.png',
        selectedIconPath: '/assets/tab/user-peach-soda-selected.png',
      },
    ];
  }
  if (category === 'cartoon') {
    return [
      {
        pagePath: '/pages/circles/index',
        text: '圈子',
        iconPath: '/assets/tab/group-grow-together-neutral.png',
        selectedIconPath: '/assets/tab/group-grow-together-selected.png',
      },
      {
        pagePath: '/pages/profile/index',
        text: '我的',
        iconPath: '/assets/tab/user-grow-together-neutral.png',
        selectedIconPath: '/assets/tab/user-grow-together-selected.png',
      },
    ];
  }
  const selected = themeId === 'lavender' ? 'v4-selected' : `${themeId}-selected`;
  return [
    {
      pagePath: '/pages/circles/index',
      text: '圈子',
      iconPath: '/assets/tab/group-v4-neutral.png',
      selectedIconPath: `/assets/tab/group-${selected}.png`,
    },
    {
      pagePath: '/pages/profile/index',
      text: '我的',
      iconPath: '/assets/tab/user-v4-neutral.png',
      selectedIconPath: `/assets/tab/user-${selected}.png`,
    },
  ];
}

Component({
  data: {
    tourBlocking: false,
    selected: 0,
    themeId: 'lavender',
    selectedColor: DEFAULT_THEME.strong,
    peachMode: false,
    list: SIMPLE_TABS,
  },
  lifetimes: {
    attached() {
      this.refreshTheme();
      tourSubscriptions.set(this, subscribeTour(() => this.refreshTour()));
      this.refreshTour();
    },
    detached() { tourSubscriptions.get(this)?.(); tourSubscriptions.delete(this); },
  },
  pageLifetimes: {
    show() {
      this.refreshTheme();
    },
  },
  methods: {
    noop() {},
    refreshTour() {
      const state = readTour();
      this.setData({ tourBlocking: state?.status === 'ACTIVE' && state.step === 0 && this.data.selected === 0 });
    },
    refreshTheme() {
      const theme = getTheme();
      this.setData({
        themeId: theme.id,
        selectedColor: theme.strong,
        peachMode: theme.id === 'peach-soda',
        list: tabsForTheme(theme.id, theme.category),
      });
    },
    setSelected(index: number) {
      this.setData({ selected: index });
      this.refreshTheme();
      this.refreshTour();
    },
    onSwitch(event: WechatMiniprogram.TouchEvent) {
      if (this.data.tourBlocking) return;
      const index = Number(event.currentTarget.dataset.index);
      const item = this.data.list[index];
      if (!item || index === this.data.selected) return;
      this.setData({ selected: index });
      wx.switchTab({ url: item.pagePath });
    },
  },
});
