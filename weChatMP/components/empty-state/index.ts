import { getTheme } from '../../utils/theme';
import { themeIcons } from '../../constants/theme-icons';

Component({
  data: { emptyThemeIcons: themeIcons(getTheme().id) },
  pageLifetimes: { show() { this.setData({ emptyThemeIcons: themeIcons(getTheme().id) }); } },
  properties: {
    icon: { type: String, value: 'book' },
    title: { type: String, value: '暂无内容' },
    description: { type: String, value: '' },
    actionText: { type: String, value: '' },
  },
  methods: {
    handleAction() {
      this.triggerEvent('action');
    },
  },
});

