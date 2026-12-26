/* Repo-native illustrations for the existing vector-based simple themes. */
const fs = require('node:fs');
const path = require('node:path');
const { APP_THEMES } = require('../.test-build/constants/themes.js');
const root = path.resolve(__dirname, '..');
const motifs = {
  lavender: '<path d="M26-36a45 45 0 1 0 8 72 35 35 0 0 1-8-72Z"/><path d="m-30 15 19-23 8 28" fill="none"/>',
  mint: '<path d="M0-48C-12-27-35-5-35 14a35 35 0 0 0 70 0C35-5 12-27 0-48Z"/><path d="M-21 19q0 17 17 20" fill="none"/>',
  sky: '<path d="M-38 29a24 24 0 0 1-5-47 32 32 0 0 1 61-7 28 28 0 0 1 20 54Z"/>',
  apricot: '<circle r="30"/><path d="M0-45v-10M0 45v10M-45 0h-10M45 0h10M-33-33l-7-7M33 33l7 7M33-33l7-7M-33 33l-7 7" fill="none"/>',
  rose: '<path d="M0-18C-30-65-65-12-24 4c-55 9-19 61 13 26 4 52 57 29 33-8 52 14 51-40 9-36 29-43-21-62-31-4Z"/><circle r="10" fill="#FFFFFF"/>',
  teal: '<path d="M-53-17q26-30 53 0t53 0M-53 10q26-30 53 0t53 0M-53 37q26-30 53 0t53 0" fill="none"/>',
  iris: '<path d="M-40 37V-5a40 40 0 0 1 80 0v42M-22 37V-5a22 22 0 0 1 44 0v42M-4 37V-5a4 4 0 0 1 8 0v42" fill="none"/>',
  sage: '<path d="M0 50V-42M0 22C-37 23-48 1-46-10-16-14 0-1 0 22Zm0-27C35-4 43-26 39-38 12-38 0-27 0-5Z"/>',
  coral: '<path d="m0 42-44-55q-8-24 13-25 16-28 31-7 16-21 31 7 21 1 13 25Z"/><path d="M0 42 0-39M0 42-28-30M0 42 28-30" fill="none"/>',
  lemon: '<path d="M-46-5c2-31 29-43 54-28l35 29c8 26-21 51-46 37l-35-24Z"/><path d="M-14-16q26-18 43 12M-19 5q12 21 34 17" fill="none"/><path d="M19-37q16-24 35-13-9 21-35 13Z"/>',
  oat: '<path d="M-43 33c-3-24 30-37 52-24 21-8 39 8 34 24Z"/><path d="M-29 0c-6-22 5-41 30-36 25-5 38 13 31 36Z"/>',
  lilac: '<path d="M0-12c-32-30-53 9-22 20-12 40 34 43 32 11 40 6 44-39 10-35C23-45-14-43 0-12Z"/><circle cx="4" cy="5" r="8" fill="#FFFFFF"/>',
  'grow-together': '<path d="M0 43V-5M0-5c-28 0-40-20-37-33 23-3 37 10 37 33Zm0-6c0-28 18-41 38-36 0 24-14 36-38 36Z"/>',
  'peach-soda': '<path d="M0-23c-23-24-53-5-43 25 8 26 26 37 43 37 18 0 36-11 44-37C54-28 23-47 0-23Z"/><path d="M0-26q-26-7-24-24 21-4 24 24Zm0 0q0-24 15-28"/>',
};
const descriptions = { lavender:'月芽', mint:'晨露', sky:'晴云', apricot:'杏日', rose:'雾玫', teal:'海浪', iris:'月拱', sage:'叶枝', coral:'贝壳', lemon:'青柠', oat:'叠石', lilac:'丁香', 'grow-together':'新芽', 'peach-soda':'蜜桃' };
function svg(theme, kind) {
  const { strong, soft, background, accent, primary, border, id } = theme;
  const ink = theme.category === 'cartoon' ? id === 'peach-soda' ? '#A34462' : '#55452B' : strong;
  const motif = (x,y,scale=1,fill=primary) => `<g transform="translate(${x} ${y}) scale(${scale})" fill="${fill}" stroke="${ink}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${motifs[id]}</g>`;
  let content;
  if (kind === 'avatar') content = `<circle cx="160" cy="160" r="138" fill="${soft}"/><circle cx="160" cy="160" r="114" fill="${background}"/>${motif(160,139,.8)}<path d="M103 243q57-63 114 0" fill="${primary}" stroke="${ink}" stroke-width="3" stroke-linecap="round"/><circle cx="248" cy="75" r="10" fill="${accent}"/>`;
  else if (kind === 'cover') content = `<circle cx="240" cy="156" r="116" fill="${soft}"/><path d="M0 262q124-66 236-11t244-21v90H0Z" fill="${soft}"/><path d="M0 288q139-73 264-3t216-27v62H0Z" fill="${accent}" opacity=".45"/>${motif(240,150,1.12)}<circle cx="103" cy="102" r="8" fill="${accent}"/><circle cx="359" cy="218" r="6" fill="${primary}"/><path d="M358 87v16m-8-8h16" stroke="${border}" stroke-width="3" stroke-linecap="round"/>`;
  else if (kind === 'image') content = `<rect x="72" y="72" width="176" height="176" rx="32" fill="${soft}"/><path d="m91 216 44-55 35 33 27-21 33 43Z" fill="${accent}" opacity=".65"/>${motif(180,128,.35)}<path d="M94 228h132" stroke="${border}" stroke-width="3" stroke-linecap="round"/>`;
  else content = `<rect x="49" y="28" width="222" height="264" rx="16" fill="${soft}" stroke="${border}" stroke-width="3"/><path d="M76 30v260" stroke="${ink}" stroke-opacity=".3" stroke-width="3"/><path d="M233 29v64l-12-9-12 9V29" fill="${accent}"/>${motif(172,153,.65)}<path d="M126 234h91m-72 15h53" stroke="${ink}" stroke-opacity=".35" stroke-width="4" stroke-linecap="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${kind==='cover'?480:320}" height="320" viewBox="0 0 ${kind==='cover'?480:320} 320"><rect width="100%" height="100%" fill="${background}"/>${content}</svg>`;
}
for (const theme of APP_THEMES) {
  const out = path.join(root, 'assets/theme-placeholders', theme.id);
  fs.mkdirSync(out, { recursive:true });
  for (const kind of theme.category === 'cartoon' ? ['book'] : ['cover','avatar','image','book']) {
    fs.writeFileSync(path.join(out, kind+'.svg'), svg(theme, kind));
  }
}
console.log('Generated per-theme vector placeholders:', descriptions);
