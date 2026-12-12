import { getHelpArticle } from '../../services/help-content';

Page({
  data: {
    id: '',
    loading: true,
    error: '',
    title: '',
    content: '',
  },

  onLoad(options: { id?: string }) {
    const id = String(options.id || '').trim();
    if (!id) {
      this.setData({ loading: false, error: '缺少文章 ID' });
      return;
    }
    this.setData({ id });
    this.load();
  },

  load() {
    this.setData({ loading: true, error: '' });
    const article = getHelpArticle(this.data.id);
    if (!article) {
      this.setData({ loading: false, error: '内容不存在或已下线' });
      return;
    }
    this.setData({ loading: false, title: article.title, content: article.content });
    wx.setNavigationBarTitle({ title: article.title });
  },
});
