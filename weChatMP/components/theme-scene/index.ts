import { getTheme } from '../../utils/theme';
import { CARTOON_SCENE_ART, themeSceneArt } from '../../constants/theme-art';

Component({
  properties: {
    themeId: { type: String, value: '' },
    scene: { type: String, value: 'garden' },
    title: { type: String, value: '' },
    subtitle: { type: String, value: '' },
    compact: { type: Boolean, value: false },
  },
  data: {
    artSrc: CARTOON_SCENE_ART.garden as string,
    peachMode: false,
  },
  lifetimes: {
    attached() {
      this.refreshArt();
    },
  },
  pageLifetimes: {
    show() {
      this.refreshArt();
    },
  },
  observers: {
    'scene, themeId'() {
      this.refreshArt();
    },
  },
  methods: {
    refreshArt() {
      const theme = getTheme();
      const scene = this.data.scene || 'garden';
      const peachMode = (this.data.themeId || theme.id) === 'peach-soda';
      this.setData({
        peachMode,
        artSrc: themeSceneArt(scene, peachMode ? 'peach-soda' : 'grow-together'),
      });
    },
  },
});
