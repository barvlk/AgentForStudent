// إعدادات حساب العرض: لا يتفعّل إلا عند ضبط الرقم الجامعي وكلمة المرور صراحة
import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSettings } from '../server/config.js';

test('demo account is disabled unless both variables are set explicitly', () => {
  const off = { demoEnabled: false, demoId: null, demoPassword: null };
  assert.deepEqual(demoSettings({}), off);
  assert.deepEqual(demoSettings({ AFS_DEMO_STUDENT_ID: '441126225' }), off);
  assert.deepEqual(demoSettings({ AFS_DEMO_PASSWORD: 'Demo2026x' }), off);
  assert.deepEqual(demoSettings({ AFS_DEMO_STUDENT_ID: '', AFS_DEMO_PASSWORD: '' }), off);
  assert.deepEqual(demoSettings({ AFS_DEMO_STUDENT_ID: 'abc', AFS_DEMO_PASSWORD: 'x' }), off);
  assert.deepEqual(demoSettings({ AFS_DEMO_STUDENT_ID: ' 441126225 ', AFS_DEMO_PASSWORD: 'Demo2026x' }),
    { demoEnabled: true, demoId: 441126225, demoPassword: 'Demo2026x' });
});
