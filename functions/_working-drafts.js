// Thao tác này và ghi nhận kết quả chốt toa cùng nằm trong một transaction.
export function finishWorkingDraft(sql, tenantId, userId, { id, revision }) {
  const key = `wholesale-work:${tenantId}:${userId}:${id}`;
  return sql`
    WITH finished AS (
      UPDATE activity_logs SET action = 'finished'
      WHERE id = ${key} AND tenant_id = ${tenantId} AND user_id = ${userId}
        AND action = 'working' AND old_data = ${revision}
      RETURNING id
    )
    SELECT CASE WHEN COUNT(*) = 1 THEN 1 ELSE CONCAT('WORKING_DRAFT_CONFLICT_', COUNT(*))::int END
    FROM finished
  `;
}

export function isWorkingDraftConflict(error) {
  return error?.code === "22P02" && error.message?.includes("WORKING_DRAFT_CONFLICT_");
}
