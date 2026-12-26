const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP_THEMES } = require('../.test-build/constants/themes.js');
const { themeIcons } = require('../.test-build/constants/theme-icons.js');
const root = path.resolve(__dirname, '..');
const geometry = svg => svg.replace(/#[\da-f]{6}\b/gi, 'PAINT');

test('every theme icon resolves locally and preserves all original SVG geometry, line widths and viewBox', () => {
  for (const theme of APP_THEMES) {
    for (const [name, url] of Object.entries(themeIcons(theme.id))) {
      const original = fs.readFileSync(path.join(root, 'assets/icons', name + '.svg'), 'utf8');
      const themed = fs.readFileSync(path.join(root, url), 'utf8');
      assert.equal(geometry(themed), geometry(original), theme.id + '/' + name);
    }
  }
});

test('navigation, interaction, attachment and popup icon paints follow each palette', () => {
  for (const theme of APP_THEMES.filter(theme => theme.id !== 'lavender')) {
    const icons = themeIcons(theme.id);
    for (const name of ['shield', 'bell', 'help', 'lock', 'share', 'heart-filled', 'comment', 'compose-image', 'voice-wave']) {
      const svg = fs.readFileSync(path.join(root, icons[name]), 'utf8');
      assert.ok(svg.includes(theme.strong), theme.id + '/' + name);
      assert.doesNotMatch(svg, /#(?:6042c7|9a7ad0|9274b8|9a89b0|b5a4c9)\b/i);
    }
    for (const name of ['media-placeholder', 'video-placeholder', 'file-placeholder', 'dialog-note']) {
      assert.ok(fs.readFileSync(path.join(root, icons[name]), 'utf8').includes(theme.control), theme.id + '/' + name);
    }
  }
});

test('warning icons, rank medals and neutral chevrons retain their established semantic paints', () => {
  for (const theme of APP_THEMES) {
    for (const name of ['dialog-warning', 'rank-medal-1', 'rank-medal-2', 'rank-medal-3', 'chevron-right', 'chevron-down']) {
      assert.equal(themeIcons(theme.id)[name], '/assets/icons/' + name + '.svg');
    }
  }
});

test('returning to the default V4 palette restores every original icon asset', () => {
  for (const [name, url] of Object.entries(themeIcons('lavender'))) {
    assert.equal(url, '/assets/icons/' + name + '.svg');
  }
});
