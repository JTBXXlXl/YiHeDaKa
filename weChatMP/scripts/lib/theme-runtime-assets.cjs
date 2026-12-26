const { APP_THEMES } = require('../../.test-build/constants/themes.js');
const { themeImages } = require('../../.test-build/constants/theme-images.js');
const { themeIcons } = require('../../.test-build/constants/theme-icons.js');
const { themeLogin } = require('../../.test-build/constants/theme-login.js');
const { CARTOON_SCENE_ART, PEACH_SCENE_ART } = require('../../.test-build/constants/theme-art.js');
const fs = require('node:fs');
const path = require('node:path');
const app = require('../../app.json');

const RELEASE_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg']);
function assertReleaseImageFormat(file) {
  if (!RELEASE_IMAGE_EXTENSIONS.has(path.posix.extname(file).toLowerCase())) {
    throw new Error('Unsupported local release image format: ' + file);
  }
}
function literalAssetPaths(source) {
  // Do not filter by supported extensions here: unsupported references must fail validation.
  return [...source.matchAll(/\bassets\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]{2,8}\b/g)].map(match => match[0]);
}

// Include references in components, controllers and CSS as well as page templates.
// Dynamic paths are enumerated separately through the theme factories below.
function literalRuntimeAssets() {
  const assets = new Set();
  function scan(relative) {
    const absolute = path.resolve(__dirname, '../..', relative);
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      const file = relative + '/' + entry.name;
      if (entry.isDirectory()) scan(file);
      else if (/\.(?:ts|wxml|wxss|json|wxs)$/.test(file)) {
        const source = fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
        for (const file of literalAssetPaths(source)) assets.add(file);
      }
    }
  }
  for (const directory of ['pages', 'feature-pages', 'components', 'custom-tab-bar', 'styles', 'constants', 'utils', 'services', 'stores', 'config']) scan(directory);
  return [...assets].sort();
}

/** Build tooling only; this complete list is not shipped in the application JS. */
function themeRuntimeAssets() {
  const assets = new Set(['/assets/brand-logo.png', '/assets/cartoon/trail.svg', PEACH_SCENE_ART, ...Object.values(CARTOON_SCENE_ART)]);
  for (const theme of APP_THEMES) {
    for (const file of [...Object.values(themeImages(theme.id)), ...Object.values(themeIcons(theme.id)), themeLogin(theme.id).art]) assets.add(file);
    for (const name of ['group', 'user']) {
      assets.add(`/assets/tab/${name}-${theme.category === 'cartoon' ? theme.id : 'v4'}-neutral.png`);
      assets.add(`/assets/tab/${name}-${theme.id === 'lavender' ? 'v4' : theme.id}-selected.png`);
    }
  }
  const routes = [...app.pages, ...app.subPackages.flatMap(pack => pack.pages.map(page => pack.root + '/' + page))];
  for (const route of routes) {
    const template = fs.readFileSync(path.resolve(__dirname, '../..', route + '.wxml'), 'utf8');
    for (const match of template.matchAll(/\bsrc="(\/assets\/[^"{}]+)"/g)) assets.add(match[1]);
  }
  return [...new Set([...assets].map(file => file.slice(1)).concat(literalRuntimeAssets()))].sort();
}
module.exports = { themeRuntimeAssets, literalRuntimeAssets, literalAssetPaths, assertReleaseImageFormat };
