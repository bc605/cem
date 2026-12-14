import type { SqlExecutor } from './db.js'
import { check, columns, effective, type Setting } from './attendance-rules.js'

export async function dutyAt(tx: SqlExecutor, employee: string, date: string) {
  const [row] = await tx.query<{ id: number; dutyId: number; starts: string; ends: string | null }>(
    `SELECT id,duty_id AS "dutyId",starts::text,ends::text FROM attendance_assignments
     WHERE employee_id=$1 AND starts<=$2 AND (ends IS NULL OR ends>=$2) ORDER BY starts DESC LIMIT 1`,
    [employee,date])
  return row ?? null
}

export async function setDutyAt(tx: SqlExecutor, employee: string, date: string,
  old: Awaited<ReturnType<typeof dutyAt>>, dutyId: number | null, ends: string | null) {
  const [boundary] = await tx.query<{ until: string | null }>(
    `SELECT (min(starts)-1)::text AS until FROM (
       SELECT starts FROM attendance_assignments WHERE employee_id=$1 AND starts>$2
       UNION ALL SELECT effective_date FROM audit_events WHERE entity_type='employee_attendance'
         AND entity_id=$1 AND after_summary ? 'dutyId' AND effective_date>$2
     ) later`, [employee,date])
  let until = ends
  if (dutyId !== null) {
    const [setting] = await tx.query<Setting>('SELECT '+columns+' FROM attendance_settings WHERE id=$1 FOR SHARE',[dutyId])
    check(setting && setting.config.kind === 'duty' && effective(setting,date),'請選擇生效中的值班制度')
    check(!ends || ends >= date,'值班結束日不可早於生效日')
    check(!setting.ends || !ends || ends <= setting.ends,'結束日超出制度有效期間')
    until = [ends,setting.ends,boundary?.until].filter((d): d is string => !!d).sort()[0] ?? null
  } else {
    check(!ends,'取消值班指派時請清空結束日')
  }

  if (old && (old.dutyId !== dutyId || (until && (!old.ends || until < old.ends)))) {
    const firstAffected = old.dutyId === dutyId ? until : date
    const conflicts = await tx.query(
      `SELECT 1 FROM (
        SELECT work_date FROM attendance_punches WHERE employee_id=$1 AND duty_id=$2
        UNION ALL SELECT work_date FROM attendance_leave_entries WHERE employee_id=$1 AND duty_id=$2 AND status IN ('pending','approved')
        UNION ALL SELECT work_date FROM employee_schedule_days WHERE employee_id=$1 AND duty_id=$2 AND status IN ('draft','pending','approved','published')
      ) used WHERE work_date >= $3::date + $4::int AND ($5::date IS NULL OR work_date<=$5) LIMIT 1`,
      [employee,old.dutyId,firstAffected,old.dutyId === dutyId ? 1 : 0,old.ends])
    check(!conflicts.length,'異動期間已有打卡、請假或排班，請核對後選擇生效日')
  }
  if (old && old.starts === date) {
    if (dutyId === null) await tx.query('DELETE FROM attendance_assignments WHERE id=$1',[old.id])
    else await tx.query('UPDATE attendance_assignments SET duty_id=$2,ends=$3 WHERE id=$1',[old.id,dutyId,until])
  } else {
    if (old) await tx.query('UPDATE attendance_assignments SET ends=$2::date-1 WHERE id=$1',[old.id,date])
    if (dutyId !== null) await tx.query('INSERT INTO attendance_assignments(employee_id,duty_id,starts,ends) VALUES ($1,$2,$3,$4)',[employee,dutyId,date,until])
  }
  return until
}
