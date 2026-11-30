-- AgentForStudent: إضافة attempted_hours إلى ملخص الطالب (PostgreSQL)
-- سبب الإصلاح: المعدل gpa مقسوم على كل الساعات المحتسبة (ومنها الراسب)، بينما earned_hours تستبعد الراسب.
-- محاكاة المعدل كانت تجمع gpa مع earned_hours فتعطي نتيجة خاطئة لمن لديه مقرر راسب.
-- attempted_hours = نفس مقام المعدل بالضبط، فتُستخدم في أي حساب تراكمي.
-- CREATE OR REPLACE VIEW في PostgreSQL يسمح بإضافة عمود جديد في آخر العرض فقط، ولهذا أضفناه في الآخر.
CREATE OR REPLACE VIEW v_student_summary AS
SELECT s.student_id, s.name, s.level,
       COUNT(e.course_code) AS courses_count,
       COALESCE(
         SUM(CASE WHEN c.credits > 0 AND e.score IS NOT NULL THEN e.points * c.credits END)
         / NULLIF(SUM(CASE WHEN c.credits > 0 AND e.score IS NOT NULL THEN c.credits END), 0),
         0) AS gpa,
       COALESCE(SUM(CASE WHEN c.credits > 0 AND e.score IS NOT NULL AND e.points > 0 THEN c.credits END), 0) AS earned_hours,
       COALESCE(SUM(CASE WHEN c.credits > 0 AND e.score IS NOT NULL THEN c.credits END), 0) AS attempted_hours
FROM students s
LEFT JOIN enrollments e ON e.student_id = s.student_id
LEFT JOIN courses c ON c.course_code = e.course_code
GROUP BY s.student_id, s.name, s.level;
