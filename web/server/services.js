// طبقة الخدمات: تجمع البيانات والتحليلات في مكان واحد (تستخدمها الـ API والوكيل معاً).
// كل البيانات تأتي من قاعدة SQL (جداول: students · courses · enrollments · tasks · users ...).
import { all, get, run, insert, tx, insertMany } from './db.js';
import { config } from './config.js';
import { createUser, ensureFixedPassword } from './auth.js';
import { generateStudents, demoStudentRows, DEMO_TASKS, PLAN, assignDomain } from './sample.js';
import { estimateAll } from './ml/bkt.js';
import { RiskModel } from './ml/risk.js';
import { schedule, PRIORITIES, isValidIsoDate, isoInDays, todayIso } from './ml/scheduler.js';
import { buildWeeklyPlan } from './ml/planner.js';
import { KnowledgeBase } from './ml/knowledge.js';
import { cumulative } from '../client/js/gpa.js';

export class ValidationError extends Error {}

export const knowledge = new KnowledgeBase();
export let riskModel = null;

// مواعيد المهام التجريبية محسوبة من "اليوم" بتوقيت الرياض (وليس توقيت الخادم UTC)
const inDays = (n) => isoInDays(n);

// ---------------------------------------------------------------- تحميل البيانات (Seed)
// المقررات (من الخطة الدراسية) تُدخَل مرة واحدة، والطلاب والتسجيلات فوقها بمفاتيح أجنبية.
async function seedCourses(a) {
  const rows = PLAN.flat().map(([code, name, credits]) => [code, name, credits, assignDomain(code)]);
  await insertMany(a, 'courses', ['course_code', 'course_name', 'credits', 'domain'], rows);
}

async function insertRecords(rows) {
  const students = [...new Map(rows.map((r) => [r.student_id, [r.student_id, r.name, r.level]])).values()];
  const enrollments = rows.map((r) => [r.student_id, r.course_code, r.term_no, r.score, r.letter, r.points]);
  await tx(async (a) => {
    await seedCourses(a);
    await insertMany(a, 'students', ['student_id', 'name', 'level'], students);
    await insertMany(a, 'enrollments', ['student_id', 'course_code', 'term_no', 'score', 'letter', 'points'], enrollments);
  });
}

export const MAX_TASKS = 50;

export async function addTask(studentId, { course, title, priority, due_date, est_hours }) {
  course = String(course ?? '').trim();
  title = String(title ?? '').trim();
  if (!course || !title) throw new ValidationError('اسم المادة والمهمة مطلوبان.');
  if (course.length > 100) throw new ValidationError('اسم المادة طويل جداً (الحد 100 حرف).');
  if (title.length > 200) throw new ValidationError('عنوان المهمة طويل جداً (الحد 200 حرف).');
  if (!PRIORITIES.includes(priority)) throw new ValidationError('أهمية غير صالحة.');
  if (due_date && !isValidIsoDate(due_date)) throw new ValidationError('التاريخ غير صحيح.');
  if (due_date && due_date < todayIso()) throw new ValidationError('موعد التسليم في الماضي. تأكد من التاريخ.');
  const hours = est_hours === '' || est_hours == null ? null : Number(est_hours);
  if (hours != null && !(hours >= 0 && hours <= 200)) throw new ValidationError('الوقت المتوقع غير صالح.');
  if ((await get('SELECT COUNT(*) AS c FROM tasks WHERE student_id = ? AND done = 0', [studentId])).c >= MAX_TASKS) {
    throw new ValidationError(`الحد الأقصى ${MAX_TASKS} مهمة معلقة؛ أنجز أو احذف بعضها أولاً.`);
  }
  // حماية من الإرسال المكرر: رفض مهمة مطابقة أُضيفت خلال آخر 10 ثوانٍ
  const dup = await get(
    'SELECT 1 FROM tasks WHERE student_id=? AND course=? AND title=? AND COALESCE(due_date,"")=? AND created_at>?',
    [studentId, course, title, due_date || '', Date.now() - 10000],
  );
  if (dup) throw new ValidationError('هذه المهمة أُضيفت للتو.');
  return insert(
    'INSERT INTO tasks (student_id, course, title, priority, due_date, est_hours, created_at) VALUES (?,?,?,?,?,?,?)',
    // إصلاح: كان `hours || null` يحوّل الصفر إلى null فتضيع قيمة "0 ساعة" المدخلة
    [studentId, course, title, priority, due_date || null, hours, Date.now()],
  );
}

// التهيئة عند أول تشغيل: بيانات وهمية + حساب العرض، ثم تدريب نموذج التنبؤ
export async function bootstrap() {
  const seeded = (await get('SELECT COUNT(*) AS c FROM enrollments')).c > 0;
  if (!seeded) {
    await insertRecords(generateStudents(100, 7));
    const sample = await all('SELECT DISTINCT student_id FROM enrollments ORDER BY student_id LIMIT 20');
    const kinds = ['واجب', 'كويز قصير', 'اختبار منتصف الفصل', 'مشروع', 'تقرير معمل'];
    for (const [i, { student_id }] of sample.entries()) {
      const courses = await all('SELECT DISTINCT c.course_name FROM enrollments e JOIN courses c ON c.course_code = e.course_code WHERE e.student_id = ?', [student_id]);
      for (let k = 0; k < 2 + (i % 3); k++) {
        await addTask(student_id, {
          course: courses[(i + k) % courses.length].course_name, title: kinds[(i + k) % kinds.length],
          priority: PRIORITIES[(i + k) % 3], due_date: inDays(((i * 5 + k * 7) % 21) - 1), est_hours: [1, 2, 3, 5, 8][(i + k) % 5],
        });
      }
    }
  }
  await resetDemo(); // حساب العرض يبدأ نظيفاً مع كل تشغيل للخادم
  // تدريب نموذج التنبؤ مرة واحدة عند الإقلاع
  riskModel = new RiskModel(config.atRiskThreshold).fit(await all('SELECT * FROM v_records'));
}

// إعادة تعيين حساب العرض: يُستدعى عند تشغيل الخادم ومرة كل يوم (وليس عند كل دخول،
// لأن الزوار يدخلون بنفس الحساب في نفس الوقت فيمسح أحدهم عمل الآخر).
// السبب: الحساب مشترك بين كل زوار الموقع، فأي مهام أو سيناريوهات يضيفها زائر يراها الجميع.
// لا نحذف الجلسات، فمن كان داخلاً يكمل ويرى البيانات النظيفة.
export async function resetDemo() {
  if (!config.demoEnabled) return false;
  const id = config.demoId;
  if (!(await get('SELECT 1 AS x FROM students WHERE student_id = ?', [id]))) await insertRecords(demoStudentRows(id, config.demoName));
  await ensureFixedPassword(id, config.demoPassword); // ينشئ الحساب إن لم يوجد، ويفك أي قفل
  await tx(async (a) => {
    await a.run('DELETE FROM tasks WHERE student_id = ?', [id]);
    await a.run('DELETE FROM gpa_scenarios WHERE student_id = ?', [id]);
  });
  for (const [course, title, priority, days, hours] of DEMO_TASKS) await addTask(id, { course, title, priority, due_date: inDays(days), est_hours: hours });
  return true;
}

// ---------------------------------------------------------------- الاستعلامات
// المعدل والساعات محسوبان داخل القاعدة عبر العرض v_student_summary (SQL بدل JavaScript)
export async function profile(studentId) {
  const s = await get('SELECT * FROM v_student_summary WHERE student_id = ?', [studentId]);
  if (!s || !s.courses_count) return null;
  const failed = await all(
    `SELECT c.course_name FROM enrollments e JOIN courses c ON c.course_code = e.course_code
     WHERE e.student_id = ? AND e.points = 0 AND c.credits > 0 ORDER BY e.term_no`, [studentId]);
  return {
    student_id: studentId, name: s.name, first_name: s.name.split(' ')[0], level: s.level,
    // earned_hours: الساعات المجتازة (للعرض فقط). attempted_hours: مقام المعدل (كل الساعات المحتسبة ومنها الراسب)،
    // وهي التي يجب أن تُستخدم مع gpa في أي حساب تراكمي (محاكاة المعدل، حاسبة المعدل).
    gpa: Math.round(s.gpa * 100) / 100, earned_hours: s.earned_hours, attempted_hours: s.attempted_hours,
    courses_count: s.courses_count, failed_courses: failed.map((r) => r.course_name),
  };
}

export const transcript = (studentId) => all('SELECT * FROM v_records WHERE student_id = ? ORDER BY term_no, course_code', [studentId]);

export async function analytics(studentId) {
  const t = await transcript(studentId);
  return {
    mastery: estimateAll(t, config.domains, config.masteryThreshold),
    risk: riskModel ? riskModel.predictDomainRisk(t, config.domains) : {},
  };
}

export const listTasks = async (studentId, includeDone = false) =>
  (await all(`SELECT * FROM tasks WHERE student_id = ? ${includeDone ? '' : 'AND done = 0'} ORDER BY id`, [studentId]))
    .map((t) => ({ ...t, done: !!t.done }));
export const scheduledTasks = async (studentId) => schedule(await listTasks(studentId));

// كل استعلام مقيَّد بـ student_id → لا يستطيع طالب لمس مهام غيره (منع IDOR)
export const setTaskDone = async (studentId, id, done = true) =>
  (await run('UPDATE tasks SET done = ? WHERE id = ? AND student_id = ?', [done ? 1 : 0, id, studentId])).changes > 0;
export const deleteTask = async (studentId, id) =>
  (await run('DELETE FROM tasks WHERE id = ? AND student_id = ?', [id, studentId])).changes > 0;

export async function weeklyPlan(studentId, hours = 10) {
  const a = await analytics(studentId);
  return buildWeeklyPlan(a.mastery, a.risk, await scheduledTasks(studentId), hours);
}

// ---------------------------------------------------------------- سيناريوهات المعدل المحفوظة
// النتيجة تُعاد حسابها في الخادم (لا نثق بقيمة العميل)، وكل استعلام مقيَّد بـ student_id.
const MAX_SCENARIOS = 20;

export async function listScenarios(studentId) {
  return (await all('SELECT * FROM gpa_scenarios WHERE student_id = ? ORDER BY id DESC', [studentId]))
    .map((r) => ({ ...r, courses: JSON.parse(r.courses) }));
}

export async function saveScenario(studentId, { name, scale, prev_gpa, prev_hours, courses }) {
  name = String(name ?? '').trim();
  if (!name) throw new ValidationError('اكتب اسماً للسيناريو.');
  if (name.length > 60) throw new ValidationError('اسم السيناريو طويل جداً (الحد 60 حرف).');
  scale = Number(scale);
  if (![4, 5].includes(scale)) throw new ValidationError('سلم غير مدعوم.');
  if (!Array.isArray(courses) || !courses.length || courses.length > 12) throw new ValidationError('أضف من 1 إلى 12 مقرراً.');
  const clean = courses.map((c) => ({ name: String(c?.name ?? '').trim().slice(0, 60), hours: Number(c?.hours), letter: String(c?.letter ?? '') }));
  let result;
  try { result = cumulative(Number(prev_gpa), Number(prev_hours), clean, scale); } catch (e) { throw new ValidationError(e.message); }
  if ((await get('SELECT COUNT(*) AS c FROM gpa_scenarios WHERE student_id = ?', [studentId])).c >= MAX_SCENARIOS) {
    throw new ValidationError(`الحد الأقصى ${MAX_SCENARIOS} سيناريو؛ احذف أحدها أولاً.`);
  }
  // حماية من الإرسال المكرر: رفض سيناريو بنفس الاسم أُضيف خلال آخر 10 ثوانٍ
  const dup = await get('SELECT 1 FROM gpa_scenarios WHERE student_id=? AND name=? AND created_at>?', [studentId, name, Date.now() - 10000]);
  if (dup) throw new ValidationError('هذا السيناريو حُفظ للتو.');
  return insert(
    'INSERT INTO gpa_scenarios (student_id, name, scale, prev_gpa, prev_hours, courses, result_gpa, created_at) VALUES (?,?,?,?,?,?,?,?)',
    [studentId, name, scale, Number(prev_gpa), Number(prev_hours), JSON.stringify(clean), result.gpa, Date.now()],
  );
}

export const deleteScenario = async (studentId, id) =>
  (await run('DELETE FROM gpa_scenarios WHERE id = ? AND student_id = ?', [id, studentId])).changes > 0;
