import { DEFAULT_THEME, findTheme } from './themes';

type LoginLayout = 'journal' | 'open' | 'garden' | 'paper' | 'cartoon';
interface LoginDesign { layout: LoginLayout; kicker: string; title: string; subtitle: string; note: string; art: string; }
const DESIGNS: Record<string, Omit<LoginDesign, 'art'>> = {
  lavender: { layout:'journal', kicker:'留一点时间给自己', title:'把坚持，写成日常', subtitle:'记录小小进步，遇见同频伙伴。', note:'每一天，都值得记下' },
  mint: { layout:'garden', kicker:'在这里，慢慢生长', title:'小小积累，悄悄发芽', subtitle:'不必着急，按自己的节奏向前。', note:'从今天的一小步开始' },
  sky: { layout:'open', kicker:'给日常一点晴朗', title:'新的一页，轻轻开始', subtitle:'让目标有方向，让坚持有回响。', note:'把想做的事，变成日常' },
  apricot: { layout:'paper', kicker:'接住今天的微光', title:'让认真，多一点温度', subtitle:'收好每一次努力，慢慢靠近喜欢的自己。', note:'欢迎来到你的日常手账' },
  rose: { layout:'journal', kicker:'留住生活里的细腻', title:'把喜欢，认真坚持', subtitle:'和同好一起，记录每一点改变。', note:'给平凡的一天留个纪念' },
  teal: { layout:'open', kicker:'像海风一样自在', title:'放轻松，也在向前', subtitle:'在安静的记录里，看见自己的节奏。', note:'让坚持成为舒服的日常' },
  iris: { layout:'journal', kicker:'为自己留一页空白', title:'让每一天，都有回响', subtitle:'写下目标，收藏属于你的成长片段。', note:'开启一段新的记录' },
  sage: { layout:'garden', kicker:'日子有自己的生长方式', title:'慢慢来，也会长大', subtitle:'和伙伴一起，把小事做成习惯。', note:'一起种下今天的期待' },
  coral: { layout:'paper', kicker:'把日常过得明亮一点', title:'向喜欢的生活，靠近', subtitle:'记录、分享，让每一份坚持被看见。', note:'今天，也为自己加油' },
  lemon: { layout:'open', kicker:'给今天添一点清新', title:'好状态，从这里开始', subtitle:'轻轻定个目标，认真走好每一小步。', note:'让日常多一点新鲜感' },
  oat: { layout:'paper', kicker:'简单一点，也丰盛一点', title:'把时间，留给值得的事', subtitle:'专注当下，收好每一天的踏实。', note:'从容记录，慢慢积累' },
  lilac: { layout:'garden', kicker:'让生活轻轻开花', title:'每一点进步，都算数', subtitle:'不急着抵达，先喜欢上向前的自己。', note:'你的成长，值得被记录' },
  'grow-together': { layout:'cartoon', kicker:'有伙伴，坚持就不孤单', title:'今天，也一起长大', subtitle:'和小伙伴一起，把成长写进每一天。', note:'新的一页，等你一起翻开' },
  'peach-soda': { layout:'cartoon', kicker:'给日常加一点甜', title:'让坚持，冒个泡', subtitle:'收集小小进步，和同好一起闪闪发光。', note:'今天也是元气满满的一天' },
};
/** Presentation only. Authentication and consent remain in the login page. */
export function themeLogin(themeId: unknown): LoginDesign {
  const theme = findTheme(themeId) || DEFAULT_THEME;
  const art = theme.id === 'grow-together' ? '/assets/login/grow-together.png'
    : theme.id === 'peach-soda' ? '/assets/peach-soda/reader.png' : `/assets/login/${theme.id}.svg`;
  return { ...DESIGNS[theme.id], art };
}
