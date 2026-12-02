// جدولة المهام حسب الأولوية: score = 100 * (0.55*importance + 0.45*urgency)
//   importance: عالية=1.0، متوسطة=0.6، عادية=0.3
//   urgency   : 1 / (1 + days_left/3)  (=1 للمتأخرة، و0.15 لمن بلا موعد)
// وعند التساوي: الأقصر وقتاً أولاً (SJF — Shortest Job First) ثم الأقدم إدخالاً.
export const PRIORITIES = ['عالية', 'متوسطة', 'عادية'];
const IMPORTANCE = { 'عالية': 1.0, 'متوسطة': 0.6, 'عادية': 0.3 };
const NO_DEADLINE_URGENCY = 0.15, W_IMPORTANCE = 0.55, W_URGENCY = 0.45;

export const urgency = (d) => (d == null ? NO_DEADLINE_URGENCY : d <= 0 ? 1 : 1 / (1 + d / 3));

// ---------- التواريخ بتوقيت مكة (Asia/Riyadh) ----------
// إصلاح: كان "اليوم" يُحسب بتوقيت الخادم، وRender يعمل بتوقيت UTC، فبين 12 و3 فجراً بتوقيت السعودية
// كانت "متأخرة/اليوم/بكرة" تخطئ بيوم. الآن نحسب تاريخ اليوم في الرياض صراحة (لا يوجد توقيت صيفي هناك).
export const TIME_ZONE = 'Asia/Riyadh';
const riyadhFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

// تاريخ اليوم في الرياض بصيغة YYYY-MM-DD
export const todayIso = (now = new Date()) => riyadhFmt.format(now);

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// رقم اليوم منذ 1970 لتاريخ YYYY-MM-DD (حساب UTC بحت فلا يتأثر بتوقيت الجهاز)، أو null إن كان تاريخاً غير حقيقي
export function dayNumber(isoDate) {
  const m = ISO_RE.exec(String(isoDate));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  // Date.UTC "يصحّح" 2026-02-30 إلى 2026-03-02؛ فإن تغيّر اليوم أو الشهر فالتاريخ غير موجود
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t / 86400000;
}
export const isValidIsoDate = (s) => dayNumber(s) != null;

// التاريخ بعد n يوم من اليوم (بتوقيت الرياض)
export function isoInDays(n, now = new Date()) {
  return new Date((dayNumber(todayIso(now)) + n) * 86400000).toISOString().slice(0, 10);
}

// today: كائن Date (يُحوَّل لتاريخ الرياض) أو نص YYYY-MM-DD
export function daysBetween(isoDate, today = new Date()) {
  const base = dayNumber(today instanceof Date ? todayIso(today) : today);
  const target = dayNumber(isoDate);
  return base == null || target == null ? null : target - base;
}

// تمييز العدد العربي للأيام
function dayWord(n) {
  const abs = Math.abs(n);
  if (abs === 1) return 'يوم';
  if (abs === 2) return 'يومان';
  if (abs >= 3 && abs <= 10) return 'أيام';
  return 'يوماً';
}

export function dueLabel(d) {
  if (d == null) return 'بدون موعد';
  if (d === 0) return 'اليوم';
  if (d === 1) return 'بكرة';
  if (d === -1) return 'متأخرة يوم';
  if (d < 0) return `متأخرة ${Math.abs(d)} ${dayWord(d)}`;
  if (d === 2) return 'بعد يومين';
  return `بعد ${d} ${dayWord(d)}`;
}

export function schedule(tasks, today = new Date()) {
  return tasks.filter((t) => !t.done).map((t) => {
    const days = t.due_date ? daysBetween(t.due_date, today) : null;
    const score = Math.round(100 * (W_IMPORTANCE * (IMPORTANCE[t.priority] ?? 0.3) + W_URGENCY * urgency(days)) * 10) / 10;
    return { task: t, score, days_left: days, overdue: days != null && days < 0, due_label: dueLabel(days) };
  }).sort((a, b) => b.score - a.score
    || (a.task.est_hours ?? Infinity) - (b.task.est_hours ?? Infinity)
    || a.task.id - b.task.id);
}

export function formatReport(items) {
  if (!items.length) return 'لا توجد مهام معلقة حالياً.';
  return ['المهام مرتبة حسب الأولوية (الأعلى أولاً):', ...items.map((s, i) =>
    `${i + 1}. ${s.task.course} — ${s.task.title} | الأهمية: ${s.task.priority} | الموعد: ${s.due_label} | درجة الأولوية: ${s.score}/100`
    + (s.task.est_hours ? ` | الوقت المتوقع: ${s.task.est_hours} ${s.task.est_hours === 1 ? 'ساعة' : s.task.est_hours === 2 ? 'ساعتان' : s.task.est_hours <= 10 ? 'ساعات' : 'ساعة'}` : ''))].join('\n');
}
