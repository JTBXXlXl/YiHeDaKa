const { test } = require('node:test');
const assert = require('node:assert/strict');
let definition;
global.Component = options => { definition = options; };
require('../.test-build/components/app-time-picker/index.js');
function instance(value, disabled = false) {
  const events = [];
  return { data: { ...definition.data, value, disabled }, events, ...definition.methods,
    getPageId() { return 'picker-page'; },
    setData(patch) { Object.assign(this.data, patch); }, triggerEvent(...args) { events.push(args); } };
}
test('custom time picker stages a change, cancellation leaves the saved time untouched', () => {
  const picker = instance('23:59'); picker.open(); assert.deepEqual(picker.data.draft, [23, 59]);
  picker.change({ detail: { value: [8, 5] } }); picker.close(); assert.deepEqual(picker.events, []); assert.equal(picker.data.value, '23:59');
  picker.open(); assert.deepEqual(picker.data.draft, [23, 59]); picker.close();
});
test('confirmation emits the existing HH:mm detail and disabled picker cannot open', () => {
  const picker = instance('00:00'); picker.open(); picker.change({ detail: { value: [8, 5] } }); picker.confirm();
  assert.deepEqual(picker.events, [['change', { value: '08:05' }]]); assert.equal(picker.data.visible, false);
  const disabled = instance('09:00', true); disabled.open(); assert.equal(disabled.data.visible, false);
});
