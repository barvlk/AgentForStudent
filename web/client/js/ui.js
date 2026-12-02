// أدوات الواجهة: تهريب HTML (منع XSS)، عرض Markdown مبسّط وآمن، إشعارات، ألوان.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

// Markdown مبسّط وآمن: يُهرَّب النص أولاً (escape) ثم تُطبَّق التحويلات — فلا يمكن حقن HTML.
// يدعم: **عريض**، *مائل*، _مائل_، `كود`، قوائم نقطية ومرقمة ومتداخلة، --- كخط فاصل، فقرات.
export function markdown(text) {
  const inline = (s) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>')
    .replace(/(^|[\s(])_(.+?)_(?=[\s).,!؟،]|$)/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = [];
  // stack يتتبع القوائم المتداخلة: كل عنصر { tag, indent }
  const stack = [];

  const closeAll = () => { while (stack.length) out.push(`</${stack.pop().tag}>`); };
  const closeTo = (indent) => { while (stack.length && stack[stack.length - 1].indent >= indent) out.push(`</${stack.pop().tag}>`); };

  for (const raw of String(text).split('\n')) {
    const line = raw.trimEnd();

    // خط فاصل: --- أو *** أو ___
    if (/^\s*[-*_]{3,}\s*$/.test(line)) { closeAll(); out.push('<hr>'); continue; }

    // عنصر قائمة: نقطية (• - *) أو مرقمة (1.)
    const li = line.match(/^(\s*)(?:([•\-*])|(\d+)\.)(\s+)(.*)$/);
    if (li) {
      const indent = li[1].length;
      const ordered = !!li[3];
      const tag = ordered ? 'ol' : 'ul';

      // إغلاق القوائم الأعمق
      while (stack.length && stack[stack.length - 1].indent > indent) out.push(`</${stack.pop().tag}>`);

      // فتح قائمة جديدة إذا كانت أعمق أو من نوع مختلف
      if (!stack.length || stack[stack.length - 1].indent < indent) {
        stack.push({ tag, indent });
        out.push(`<${tag}>`);
      } else if (stack[stack.length - 1].tag !== tag) {
        out.push(`</${stack.pop().tag}>`);
        stack.push({ tag, indent });
        out.push(`<${tag}>`);
      }
      out.push(`<li>${inline(li[5])}</li>`);
      continue;
    }

    // سطر متداخل (تكملة لعنصر القائمة السابق)
    if (stack.length && /^\s{2,}\S/.test(raw) && out.length) {
      out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, `<br>${inline(line.trim())}</li>`);
      continue;
    }

    closeAll();
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  closeAll();
  return out.join('');
}

export function toast(message, kind = '') {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  box.append(el);
  setTimeout(() => { el.style.transition = 'opacity .4s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 400); }, 4200);
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const pct = (x) => `${Math.round(x * 100)}%`;

// لون حسب القيمة: أخضر = جيد، أصفر = متوسط، أحمر = سيئ (عكسي للمخاطر)
export const goodColor = (v) => (v >= 0.8 ? 'var(--good)' : v >= 0.5 ? 'var(--warn)' : 'var(--bad)');
export const riskColor = (v) => (v >= 0.6 ? 'var(--bad)' : v >= 0.35 ? 'var(--warn)' : 'var(--good)');
export const scoreColor = (s) => (s >= 90 ? 'var(--good)' : s >= 80 ? 'var(--accent)' : s >= 75 ? 'var(--warn)' : 'var(--bad)');
export const PRIORITY_COLOR = { 'عالية': 'var(--bad)', 'متوسطة': 'var(--warn)', 'عادية': 'var(--good)' };

// تمييز العدد العربي: القاعدة: 1 → مفرد، 2 → مثنى، 3-10 → جمع، 11+ → تمييز (مفرد منصوب)
// forms = { one, two, few, many } — few للـ 3-10، many للـ 11+
export function pluralAr(n, forms) {
  const abs = Math.abs(n);
  if (abs === 0) return forms.many ?? forms.few;
  if (abs === 1) return forms.one;
  if (abs === 2) return forms.two;
  if (abs >= 3 && abs <= 10) return forms.few;
  return forms.many;
}

export const HOURS_FORMS = { one: 'ساعة', two: 'ساعتان', few: 'ساعات', many: 'ساعة' };
export const DAYS_FORMS = { one: 'يوم', two: 'يومان', few: 'أيام', many: 'يوماً' };

export function animateBars(root) {
  requestAnimationFrame(() => requestAnimationFrame(() => $$('[data-w]', root).forEach((el) => { el.style.width = el.dataset.w; })));
}
