const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
process.env.EASYHE_VISUAL_OUTPUT = 'tmp/theme-placeholder-harness';
require('./build-peach-visual-harness.cjs');
const output = path.join(root,process.env.EASYHE_VISUAL_OUTPUT);
const { APP_THEMES } = require('../.test-build/constants/themes.js');
const { themeData } = require('../.test-build/utils/theme.js');
const { themeImages } = require('../.test-build/constants/theme-images.js');
const app = JSON.parse(fs.readFileSync(path.join(output,'app.json'),'utf8'));
app.pages.push('pages/placeholder-gallery/index');
fs.writeFileSync(path.join(output,'app.json'),JSON.stringify(app,null,2));
const folder = path.join(output,'pages/placeholder-gallery');
fs.mkdirSync(folder,{recursive:true});
const data = { ...themeData(APP_THEMES[0]), realSrc:'/assets/brand-logo.png', brokenSrc:'/assets/placeholder-test-missing.png',
  probes:APP_THEMES.flatMap(t=>Object.entries(themeImages(t.id)).map(([kind,src])=>({id:t.id+'/'+kind,src}))),
  loadedAssets:[], failedAssets:[] };
fs.writeFileSync(path.join(folder,'index.js'),`Page({data:${JSON.stringify(data)},assetLoaded(e){this.setData({loadedAssets:[...this.data.loadedAssets,e.currentTarget.dataset.id]})},assetFailed(e){this.setData({failedAssets:[...this.data.failedAssets,e.currentTarget.dataset.id]})}});`);
fs.writeFileSync(path.join(folder,'index.json'),'{"navigationBarTitleText":"主题占位图验收"}');
fs.writeFileSync(path.join(folder,'index.wxml'),`<page-meta page-style="{{appThemeStyle}}" />
<view class="gallery" style="{{appThemeStyle}}">
  <text class="title">{{appThemeName}}</text><text class="subtitle">默认图片 · 微信原生渲染</text>
  <view class="card"><text class="label">圈子 / 活动封面</text><theme-image class="cover" theme-id="{{appThemeId}}" kind="cover" /></view>
  <view class="row card"><view><text class="label">头像</text><theme-image class="avatar" theme-id="{{appThemeId}}" kind="avatar" /></view><view><text class="label">普通图片</text><theme-image class="image" theme-id="{{appThemeId}}" kind="image" /></view><view><text class="label">书籍封面</text><theme-image class="book" theme-id="{{appThemeId}}" kind="book" /></view></view>
  <view class="row card"><view><text class="label">缺省附件</text><media-preview id="emptyMedia" class="image" theme-id="{{appThemeId}}" /></view><view><text class="label">加载失败</text><theme-image id="brokenImage" class="image" theme-id="{{appThemeId}}" src="{{brokenSrc}}" /></view><view><text class="label">已有图片</text><theme-image id="realImage" class="image" theme-id="{{appThemeId}}" src="{{realSrc}}" /></view></view>
  <view class="probes"><image wx:for="{{probes}}" wx:key="id" src="{{item.src}}" data-id="{{item.id}}" bindload="assetLoaded" binderror="assetFailed" /></view>
</view>`);
fs.writeFileSync(path.join(folder,'index.wxss'),`.gallery{padding:24rpx;background:var(--color-background);min-height:100vh;box-sizing:border-box}.title{display:block;font-size:32rpx;color:var(--color-primary-strong)}.subtitle{display:block;font-size:22rpx;color:var(--color-text-secondary);margin:6rpx 0 20rpx}.card{padding:20rpx;margin-bottom:18rpx;border:1px solid var(--color-primary-border);border-radius:24rpx;background:#fff}.label{display:block;font-size:22rpx;color:var(--color-text-secondary);margin-bottom:12rpx}.cover{width:100%;height:240rpx;border-radius:16rpx}.row{display:flex;justify-content:space-between;gap:16rpx}.avatar{width:112rpx;height:112rpx;border-radius:50%}.image{width:150rpx;height:150rpx;border-radius:16rpx}.book{width:112rpx;height:150rpx;border-radius:12rpx}.probes{position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none}.probes image{position:absolute;width:1px;height:1px}`);
console.log('Added native placeholder gallery and 56 local asset decode probes.');
