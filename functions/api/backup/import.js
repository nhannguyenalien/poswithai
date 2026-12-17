import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth } from "../../_auth.js";
import { BACKUP_TABLES, BACKUP_VERSION } from "./_tables.js";

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const quote = name => '"' + name.replaceAll('"', '""') + '"';
export function validateBackup(body, tenantId, columns) {
  if (!object(body) || !object(body.data)) throw new Error('File backup thiếu dữ liệu hợp lệ');
  if (![1, BACKUP_VERSION].includes(body.version)) throw new Error('Phiên bản backup không được hỗ trợ');
  if (body.tenant_id !== tenantId) throw new Error('File backup thuộc cửa hàng khác');
  const known = new Map(BACKUP_TABLES.map(t => [t.name,t]));
  for (const name of Object.keys(body.data)) if (!known.has(name)) throw new Error(`Bảng không được hỗ trợ: ${name}`);
  const missing = BACKUP_TABLES.filter(t => !(t.name in body.data)).map(t => t.name);
  if (body.version === BACKUP_VERSION && BACKUP_TABLES.some(t => !t.optional && !(t.name in body.data))) throw new Error('File backup thiếu bảng dữ liệu');
  for (const t of BACKUP_TABLES) {
    if (!(t.name in body.data)) continue;
    const rows = body.data[t.name];
    if (!Array.isArray(rows)) throw new Error(`Dữ liệu ${t.name} phải là danh sách`);
    if (!object(body.counts) || body.counts[t.name] !== rows.length) throw new Error(`Số dòng ${t.name} không khớp`);
    const ids = new Set();
    const signature = rows.length && Object.keys(rows[0] || {}).sort().join(',');
    for (const row of rows) {
      if (!object(row) || !row[t.pk] || ids.has(row[t.pk])) throw new Error(`ID thiếu hoặc trùng trong ${t.name}`);
      ids.add(row[t.pk]);
      if (t.tenantFilter && row.tenant_id !== tenantId) throw new Error(`Dữ liệu ${t.name} thuộc cửa hàng khác`);
      if (Object.keys(row).sort().join(',') !== signature || Object.keys(row).some(c => !columns.get(t.name)?.has(c))) throw new Error(`Cột dữ liệu ${t.name} không hợp lệ`);
    }
  }
  return missing.length ? [`File backup cũ không chứa: ${missing.join(', ')}. Những bảng này được giữ nguyên.`] : [];
}

export async function restoreBackup(sql, tenantId, body) {
  const metadata = await sql(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`);
  const columns = new Map();
  for (const c of metadata) {
    if (!columns.has(c.table_name)) columns.set(c.table_name,new Set());
    columns.get(c.table_name).add(c.column_name);
  }
  const warnings = validateBackup(body, tenantId, columns);
  const fks = await sql(`SELECT tc.table_name, kcu.column_name, ccu.table_name AS target_table, ccu.column_name AS target_column
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu ON tc.constraint_name=kcu.constraint_name AND tc.constraint_schema=kcu.constraint_schema
    JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name=tc.constraint_name AND ccu.constraint_schema=tc.constraint_schema
    WHERE tc.constraint_type='FOREIGN KEY' AND tc.table_schema='public'`);
  const descriptors = new Map(BACKUP_TABLES.map(t=>[t.name,t]));
  function owner(table, alias) {
    if (columns.get(table)?.has('tenant_id')) return `${alias}.tenant_id`;
    const desc = descriptors.get(table);
    if (desc?.parentTable) return `(SELECT tenant_id FROM ${quote(desc.parentTable)} WHERE id=${alias}.${quote(desc.parentKey)})`;
    if (table === 'tenants') return `${alias}.id`;
    throw new Error('Không thể xác minh cửa hàng của dữ liệu liên kết');
  }
  const queries = [];
  // Prevent concurrent changes between ownership checks and upserts.
  queries.push(sql(`LOCK TABLE ${BACKUP_TABLES.map(t=>quote(t.name)).join(',')} IN SHARE ROW EXCLUSIVE MODE`));
  const assertion = (condition, params) => queries.push(sql(`SELECT 1 / CASE WHEN EXISTS (${condition}) THEN 0 ELSE 1 END AS valid`,params));
  for (const t of BACKUP_TABLES) {
    const rows = body.data[t.name] || [];
    if (!rows.length) continue;
    const recordset = `json_populate_recordset(NULL::${quote(t.name)}, $1::json)`;
    assertion(`SELECT 1 FROM ${quote(t.name)} existing JOIN ${recordset} incoming ON existing.${quote(t.pk)}=incoming.${quote(t.pk)} WHERE ${owner(t.name,'existing')} IS DISTINCT FROM $2::text`,[JSON.stringify(rows.map(row=>({[t.pk]:row[t.pk]}))),tenantId]);
  }
  for (const t of BACKUP_TABLES) {
    const rows = body.data[t.name] || [];
    if (!rows.length) continue;
    const cols = Object.keys(rows[0]);
    const payload = t.selfParentCol ? rows.map(row=>({...row,[t.selfParentCol]:null})) : rows;
    const update = t.keepExisting ? '' : cols.filter(c=>c!==t.pk).map(c=>`${quote(c)}=EXCLUDED.${quote(c)}`).join(',');
    queries.push(sql(`INSERT INTO ${quote(t.name)} (${cols.map(quote).join(',')}) SELECT ${cols.map(quote).join(',')} FROM json_populate_recordset(NULL::${quote(t.name)}, $1::json) ON CONFLICT (${quote(t.pk)}) ${update ? 'DO UPDATE SET '+update : 'DO NOTHING'}`,[JSON.stringify(payload)]));
  }
  if (body.data.categories?.length) queries.push(sql(`UPDATE categories c SET parent_id=r.parent_id FROM json_populate_recordset(NULL::categories,$1::json) r WHERE c.id=r.id AND c.tenant_id=$2`,[JSON.stringify(body.data.categories),tenantId]));
  // Check every foreign key on imported rows, including parents already in the database.
  for (const fk of fks) {
    const t = descriptors.get(fk.table_name);
    const rows = body.data[fk.table_name];
    if (!t || !rows?.length) continue;
    assertion(`SELECT 1 FROM ${quote(t.name)} child JOIN json_populate_recordset(NULL::${quote(t.name)},$1::json) incoming ON child.${quote(t.pk)}=incoming.${quote(t.pk)} JOIN ${quote(fk.target_table)} parent ON child.${quote(fk.column_name)}=parent.${quote(fk.target_column)} WHERE ${owner(fk.target_table,'parent')} IS DISTINCT FROM $2::text`,[JSON.stringify(rows.map(row=>({[t.pk]:row[t.pk]}))),tenantId]);
  }
  await sql.transaction(queries);
  return { restored:true, warnings, summary:Object.fromEntries(BACKUP_TABLES.map(t=>[t.name,{restored:body.data[t.name]?.length || 0,total:body.data[t.name]?.length || 0}])) };
}

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  if (auth.isApiToken) return errorJson('Chỉ tài khoản đăng nhập mới được khôi phục dữ liệu',403);
  if (context.request.method !== 'POST') return errorJson('Method not allowed',405);
  let body;
  try { body = await context.request.json(); } catch { return errorJson('File không phải JSON hợp lệ',400); }
  try { return json(await restoreBackup(getDb(context.env),auth.tenantId,body)); }
  catch { return errorJson('Không thể khôi phục: kiểm tra đúng cửa hàng, phiên bản, số dòng và các liên kết dữ liệu. Không có thay đổi nào được lưu. Hãy tải bản sao lưu mới hoặc liên hệ kỹ thuật.',422); }
}
