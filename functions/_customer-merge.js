// Gộp khách trùng: chuyển mọi dữ liệu sang 1 khách giữ lại rồi xoá các bản trùng.
// Mỗi lần gộp lưu ảnh chụp vào activity_logs để hoàn tác được.
import { cleanName, phoneDigits } from "./_customers.js";

// Thông tin được bổ sung cho khách giữ lại nếu đang để trống (lấy từ bản gộp đầu tiên có).
export const FILL_FIELDS = ["phone", "email", "id_card", "address", "tax_code", "dob", "id_issue_date", "bank_name", "bank_account"];
// Link chat hỗ trợ đi cả bộ, chỉ bổ sung khi khách giữ lại chưa có link.
export const SUPPORT_FIELDS = ["support_chat_url", "support_chat_session", "support_chat_created_at"];

export const quote = name => `"${String(name).replaceAll('"', '""')}"`;

/**
 * Mọi cột đang trỏ tới khách hàng, hỏi thẳng database để không sót bảng nào:
 * cột tên customer_id, cộng các khoá ngoại tham chiếu bảng customers.
 */
export async function customerReferences(sql) {
  const rows = await sql`
    WITH refs AS (
      SELECT c.table_name, c.column_name
      FROM information_schema.columns c
      JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = 'public' AND c.column_name = 'customer_id' AND c.table_name <> 'customers'
      UNION
      SELECT r.relname::text, a.attname::text
      FROM pg_constraint k
      JOIN pg_class r ON r.oid = k.conrelid
      JOIN pg_namespace n ON n.oid = r.relnamespace AND n.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
      WHERE k.contype = 'f' AND k.confrelid = 'public.customers'::regclass
    )
    SELECT refs.table_name, refs.column_name,
           EXISTS (SELECT 1 FROM information_schema.columns i WHERE i.table_schema = 'public' AND i.table_name = refs.table_name AND i.column_name = 'id') AS has_id
    FROM refs ORDER BY 1, 2
  `;
  return rows.map(r => ({ table: r.table_name, column: r.column_name, hasId: r.has_id }));
}

const nameKey = name => cleanName(name).toLowerCase();

/**
 * Gom khách trùng tên. kind:
 *  "same_phone"  — mọi bản có số đều cùng một số (khả năng cao là một người)
 *  "diff_phone"  — nhiều số khác nhau (có thể là nhiều người, cần xem kỹ)
 *  "no_phone"    — không bản nào có số
 * Trong nhóm, khách nên giữ (nhiều dữ liệu nhất, có số, tạo trước) đứng đầu.
 */
export function groupDuplicates(members) {
  const groups = new Map();
  for (const member of members) {
    const key = nameKey(member.name);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(member);
  }
  const order = { same_phone: 0, no_phone: 1, diff_phone: 2 };
  return [...groups.values()].filter(list => list.length > 1).map(list => {
    const phones = new Set(list.map(m => phoneDigits(m.phone)).filter(Boolean));
    const sorted = [...list].sort((a, b) => (b.links || 0) - (a.links || 0)
      || Number(!!phoneDigits(b.phone)) - Number(!!phoneDigits(a.phone))
      || String(a.created_at).localeCompare(String(b.created_at)));
    return { name: cleanName(sorted[0].name), kind: phones.size === 0 ? "no_phone" : phones.size === 1 ? "same_phone" : "diff_phone", members: sorted };
  }).sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name, "vi"));
}

/** Các mâu thuẫn khiến hai bản có thể là hai người khác nhau. */
export function mergeConflicts(customers) {
  const distinct = pick => new Set(customers.map(pick).filter(Boolean)).size > 1;
  const conflicts = [];
  if (distinct(c => nameKey(c.name))) conflicts.push("tên khác nhau");
  if (distinct(c => phoneDigits(c.phone))) conflicts.push("số điện thoại khác nhau");
  if (distinct(c => String(c.tax_code || "").trim())) conflicts.push("mã số thuế khác nhau");
  if (distinct(c => String(c.id_card || "").trim())) conflicts.push("số CCCD khác nhau");
  return conflicts;
}
