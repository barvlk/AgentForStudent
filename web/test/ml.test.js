import test from 'node:test';
import assert from 'node:assert/strict';
import { safeCalculate, UnsafeExpressionError } from '../server/ml/calc.js';
import { bktUpdate, estimateMastery, DEFAULT_PARAMS } from '../server/ml/bkt.js';
import { schedule, urgency, todayIso, isoInDays, daysBetween, isValidIsoDate } from '../server/ml/scheduler.js';
import { RandomForest, rocAuc } from '../server/ml/forest.js';
import { KnowledgeBase } from '../server/ml/knowledge.js';
import { Random } from '../server/ml/rng.js';
import { buildWeeklyPlan } from '../server/ml/planner.js';

test('calc: operations and precedence', () => {
  assert.equal(safeCalculate('2 + 3 * 4'), 14);
  assert.equal(safeCalculate('(85*3 + 90*4) / 7'), 87.857142857142861);
  assert.equal(safeCalculate('2 ** 3 ** 2'), 512);
  assert.equal(safeCalculate('-3 + +5'), 2);
  assert.equal(safeCalculate('7 // 2'), 3);
  assert.equal(safeCalculate('7 % 4'), 3);
  assert.equal(safeCalculate('10 × 2 ÷ 4'), 5);
});

test('calc: rejects anything that is not arithmetic', () => {
  for (const bad of ['process.exit()', 'constructor', '2 + a', '__import__("os")', '1 / 0', '2 ** 1000', '(1 + 2', '', '1 +']) {
    assert.throws(() => safeCalculate(bad), UnsafeExpressionError, bad);
  }
});

test('bkt: success raises mastery, failure lowers it', () => {
  const p = DEFAULT_PARAMS.Programming;
  assert.ok(bktUpdate(0.5, true, p) > 0.5);
  assert.ok(bktUpdate(0.5, false, p) < 0.5);
  const high = [1, 2, 3].map((t) => ({ domain: 'AI', term_no: t, score: 95 }));
  const low = [1, 2, 3].map((t) => ({ domain: 'AI', term_no: t, score: 60 }));
  assert.ok(estimateMastery(high, 'AI').probability > estimateMastery(low, 'AI').probability);
  assert.equal(estimateMastery([], 'AI').label, 'لا توجد بيانات');
});

test('scheduler: urgency, importance and SJF tie-break', () => {
  assert.equal(urgency(null), 0.15);
  assert.equal(urgency(-2), 1);
  assert.ok(urgency(1) > urgency(10));
  const mk = (id, priority, days, hours, done = false) => ({ id, course: 'c', title: `t${id}`, priority, due_date: days == null ? null : isoInDays(days), est_hours: hours, done });
  const out = schedule([mk(1, 'عادية', 30, 1), mk(2, 'عالية', 1, 5), mk(3, 'عالية', 1, 2), mk(4, 'عالية', 0, 1, true)]);
  assert.deepEqual(out.map((s) => s.task.id), [3, 2, 1]); // 3 قبل 2 (نفس الدرجة، أقصر وقتاً)، والمنجزة مستبعدة
});

test('random forest learns a separable pattern; AUC computed correctly', () => {
  const rng = new Random(1);
  const X = [], y = [];
  for (let i = 0; i < 300; i++) { const a = rng.float(), b = rng.float(); X.push([a, b, rng.float()]); y.push(a + 0.2 * b > 0.6 ? 1 : 0); }
  const rf = new RandomForest({ nTrees: 40, seed: 3 }).fit(X.slice(0, 220), y.slice(0, 220));
  const scores = X.slice(220).map((x) => rf.predictProba(x));
  assert.ok(rocAuc(y.slice(220), scores) > 0.9);
  assert.ok(rf.importance[0] > rf.importance[2]);
  assert.equal(rocAuc([0, 0, 1, 1], [0.1, 0.2, 0.8, 0.9]), 1);
  assert.equal(rocAuc([0, 1], [0.5, 0.5]), 0.5);
});

test('knowledge base: Arabic retrieval tolerates variants', () => {
  const kb = new KnowledgeBase();
  assert.match(kb.search('اشرح لي خوارزمية SJF')[0].text, /SJF/);
  assert.match(kb.search('الشجرة الثنائية')[0].text, /BST/);
  assert.match(kb.search('سكروم')[0].text, /Scrum/);
  assert.equal(kb.search('').length, 0);
});

test('planner: hours follow need and sum close to budget', () => {
  const mastery = { AI: { probability: 0.9, observations: 3 }, Math: { probability: 0.2, observations: 3 } };
  const plan = buildWeeklyPlan(mastery, { AI: 0.1, Math: 0.8 }, [], 10);
  assert.equal(plan.focus[0].domain, 'Math');
  assert.ok(plan.focus[0].hours > plan.focus[1].hours);
  assert.ok(Math.abs(plan.focus.reduce((a, f) => a + f.hours, 0) - 10) <= 1);
});

// توزيع فرق التقريب: مجموع الساعات يساوي المطلوب بالضبط
test('planner: rounding remainder is redistributed so the total matches exactly', () => {
  const four = (p) => ({ AI: { probability: p, observations: 3 }, Math: { probability: p, observations: 3 }, Programming: { probability: p, observations: 3 }, Systems: { probability: p, observations: 3 } });
  const equalRisk = { AI: 0.5, Math: 0.5, Programming: 0.5, Systems: 0.5 };
  // كانت 4 × 0.5 = ساعتين بدل ساعة واحدة
  assert.equal(buildWeeklyPlan(four(0.5), equalRisk, [], 1).focus.reduce((a, f) => a + f.hours, 0), 1);
  const rng = new Random(11);
  for (let i = 0; i < 300; i++) {
    const mastery = Object.fromEntries(['AI', 'Math', 'Programming', 'Systems'].map((d) => [d, { probability: rng.float(), observations: 3 }]));
    const risk = Object.fromEntries(['AI', 'Math', 'Programming', 'Systems'].map((d) => [d, rng.float()]));
    const hours = rng.int(1, 61);
    const plan = buildWeeklyPlan(mastery, risk, [], hours);
    assert.equal(plan.focus.reduce((a, f) => a + f.hours, 0), hours, `hours=${hours}`);
    assert.ok(plan.focus.every((f) => f.hours >= 0 && f.hours * 2 === Math.round(f.hours * 2)));
  }
});

// التواريخ: "اليوم" بتوقيت الرياض، ورفض التواريخ غير الموجودة
test('dates: Riyadh "today" and real calendar dates only', () => {
  // 22:30 UTC يوم 29 = 01:30 فجراً يوم 30 في الرياض (كان الخادم بتوقيت UTC يعتبره يوم 29)
  assert.equal(todayIso(new Date('2026-11-29T22:30:00Z')), '2026-11-30');
  assert.equal(todayIso(new Date('2026-11-29T20:59:00Z')), '2026-11-29');
  assert.equal(isoInDays(1, new Date('2026-12-31T21:30:00Z')), '2027-01-02');
  assert.equal(daysBetween('2026-11-30', new Date('2026-11-29T22:30:00Z')), 0);
  assert.equal(daysBetween('2026-03-01', '2026-02-28'), 1);
  for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-04-31', '2025-02-29', '2026-1-5', 'abc', '']) assert.equal(isValidIsoDate(bad), false, bad);
  for (const ok of ['2028-02-29', '2026-12-31', '2026-01-01']) assert.equal(isValidIsoDate(ok), true, ok);
});

test('planner: strong domains still get a minimum review block, total stays', () => {
  const mastery = {
    AI: { probability: 0.99, observations: 3 }, Math: { probability: 0.2, observations: 3 },
    Programming: { probability: 1, observations: 3 }, Systems: { probability: 0.99, observations: 3 },
  };
  const plan = buildWeeklyPlan(mastery, { AI: 0.01, Math: 0.6, Programming: 0.01, Systems: 0.02 }, [], 10);
  assert.ok(plan.focus.every((f) => f.hours >= 0.5));
  assert.ok(Math.abs(plan.focus.reduce((a, f) => a + f.hours, 0) - 10) <= 0.5);
  assert.equal(plan.focus[0].domain, 'Math');
});
