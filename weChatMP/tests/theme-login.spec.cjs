const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {APP_THEMES,DEFAULT_THEME}=require('../.test-build/constants/themes.js');
const {themeLogin}=require('../.test-build/constants/theme-login.js');
const {themeData}=require('../.test-build/utils/theme.js');
const root=path.resolve(__dirname,'..');
test('every theme resolves its own complete login design and local artwork',()=>{
 const titles=new Set(),art=new Set();
 for(const theme of APP_THEMES){
  const d=themeLogin(theme.id);assert.deepEqual(themeData(theme).appThemeLogin,d);
  for(const key of ['layout','kicker','title','subtitle','note','art'])assert.ok(d[key],theme.id+' '+key);
  assert.ok(fs.existsSync(path.join(root,d.art)),theme.id+' artwork');titles.add(d.title);art.add(d.art);
 }
 assert.equal(titles.size,14);assert.equal(art.size,14);
 assert.deepEqual(themeLogin('__proto__'),themeLogin(DEFAULT_THEME.id));
 assert.deepEqual(themeLogin(null),themeLogin(DEFAULT_THEME.id));
});
test('login retains consent, login, skip and legal bindings while leaving legacy layout selectors',()=>{
 const text=fs.readFileSync(path.join(root,'pages/login/index.wxml'),'utf8');
 assert.match(text,/id="login-action"[\s\S]*?bindtap="handleLogin"/);
 assert.match(text,/class="login-action \{\{loginDisabled/);
 assert.match(text,/class="login-cancel"[^>]*disabled="\{\{isSubmitting\}\}"[^>]*bindtap="handleCancel"/);
 assert.match(text,/<checkbox-group[^>]*bindchange="onAgreeChange"/);
 assert.match(text,/<checkbox[^>]*value="agree"[^>]*checked="\{\{agreed\}\}"/);
 assert.match(text,/catchtap="openServiceAgreement"/);assert.match(text,/catchtap="openPrivacyPolicy"/);
 assert.match(text,/wx:if="\{\{errorText\}\}"/);
 assert.doesNotMatch(text,/v4-page|v4-light-page|brand-logo|login-brand/);
});
