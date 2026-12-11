import { getDb, json, errorJson, handleOptions } from "../_db.js";
import { requireAuth, requirePermission, sha256Hex } from "../_auth.js";
import { digestHex, documentStorage, generateLinkToken, inspectUpload, logEvent, streamDocument } from "../_documents.js";
import { s3DeleteObject, s3PutObject } from "../_s3.js";

const PDF_LIMIT = 25 * 1024 * 1024;
const WORD_LIMIT = 5 * 1024 * 1024;
const denied = () => errorJson("Không tìm thấy hợp đồng hoặc link đã được thu hồi", 404);
const bad = message => errorJson(message, 422);
const conflict = () => errorJson("Hợp đồng vừa thay đổi. Vui lòng tải lại trang.", 409);
const result = (data, status) => json(data, status, { "Cache-Control": "private, no-store" });

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const { request, env } = context;
  const method = request.method;
  if (!["GET", "POST"].includes(method)) return errorJson("Phương thức không được hỗ trợ", 405);
  const params = new URL(request.url).searchParams;
  const publicAccess = params.get("access") === "customer";
  let auth;
  let tokenHash = null;
  if (publicAccess) {
    const token = request.headers.get("Authorization")?.match(/^Bearer (dl_[a-f0-9]{48})$/)?.[1];
    if (!token) return denied();
    tokenHash = await sha256Hex(token);
  } else {
    auth = await requireAuth(context);
    if (auth instanceof Response) return auth;
    const allowed = await requirePermission(context, auth, method === "GET" ? "documents.read" : "documents.write");
    if (allowed instanceof Response) return allowed;
  }

  const sql = getDb(env);
  const action = params.get("action") || "";
  const id = params.get("id");

  if (!publicAccess && !id) {
    if (method === "GET" && action === "templates") {
      const cursor = params.get("before") || "";
      const items = await sql`
        SELECT t.id, t.name FROM contract_templates t
        WHERE t.tenant_id = ${auth.tenantId}
          AND (${cursor} = '' OR (t.created_at, t.id) < (
            SELECT p.created_at, p.id FROM contract_templates p WHERE p.tenant_id = t.tenant_id AND p.id = ${cursor}))
        ORDER BY t.created_at DESC, t.id DESC LIMIT 51
      `;
      return result(page(items, 50));
    }
    if (method === "GET") return listContracts(sql, auth.tenantId, params);
    if (action === "template") return createTemplate(sql, env, auth, request);
    if (action === "create") return createContract(sql, auth, request);
    return bad("Thao tác không hợp lệ");
  }

  const [contract] = await sql`
    SELECT c.*, t.fields, t.file AS template_file, t.name AS template_name, k.name AS customer_name
    FROM contracts c
    JOIN contract_templates t ON t.id = c.template_id AND t.tenant_id = c.tenant_id
    JOIN customers k ON k.id = c.customer_id AND k.tenant_id = c.tenant_id
    WHERE (${publicAccess} AND c.token_hash = ${tokenHash})
       OR (NOT ${publicAccess} AND c.tenant_id = ${auth?.tenantId ?? null} AND c.id = ${id})
  `;
  if (!contract) return denied();

  if (method === "GET") {
    if (action === "file") {
      const files = { issued: contract.issued_pdf, customer: contract.customer_pdf, final: contract.final_pdf };
      const file = Object.hasOwn(files, params.get("version")) && files[params.get("version")];
      return file ? streamDocument(env, file) : denied();
    }
    const { title, status, fields, revision, customer_name, template_name } = contract;
    return result({
      id: contract.id, title, status, fields, revision, customer_name, template_name,
      shared: Boolean(contract.token_hash),
      defaults: status === "editing" ? contract.defaults : {},
      files: { issued: !!contract.issued_pdf, customer: !!contract.customer_pdf, final: !!contract.final_pdf },
    });
  }

  if (!publicAccess && ["share", "revoke"].includes(action)) {
    const link = action === "share" ? await generateLinkToken() : null;
    const rows = await sql`
      UPDATE contracts SET token_hash = ${link?.hash ?? null}, revision = revision + 1
      WHERE id = ${contract.id} AND tenant_id = ${auth.tenantId} AND revision = ${contract.revision}
      RETURNING id
    `;
    if (!rows.length) return conflict();
    await logEvent(sql, auth.tenantId, { action: `contract_${action}`, actor: auth.userId, detail: { contract_id: contract.id } });
    return result({ token: link?.token ?? null });
  }

  const transition = publicAccess
    ? { fill: ["editing", "awaiting_customer"], sign: ["awaiting_customer", "awaiting_shop"] }
    : { finish: ["awaiting_shop", "complete"] };
  const step = Object.hasOwn(transition, action) && transition[action];
  if (!step || contract.status !== step[0]) return conflict();

  const form = await readForm(request, action === "fill" ? 128 * 1024 : PDF_LIMIT + 256 * 1024);
  if (!form) return bad("Dữ liệu gửi lên không hợp lệ hoặc vượt quá dung lượng");
  if (form.get("revision") !== String(contract.revision)) return conflict();

  let bytes;
  if (action === "fill") {
    const values = {};
    for (const field of contract.fields) {
      const value = String(form.get(field) ?? "").trim();
      if (!value || value.length > 500 || /[\u0000-\u001f\u007f]/.test(value)) return bad(`Kiểm tra lại mục ${field}`);
      values[field] = value;
    }
    const source = await streamDocument(env, contract.template_file);
    if (!source.ok) return source;
    const rendered = await renderer(env, "render", await source.blob(), values);
    if (!rendered.ok) return rendered;
    bytes = await rendered.arrayBuffer();
  } else {
    if (action === "finish" && form.get("verified") !== "yes") return bad("Cần xác nhận đã kiểm tra chữ ký hai bên");
    const upload = form.get("file");
    if (!upload?.arrayBuffer || upload.size > PDF_LIMIT || !/\.pdf$/i.test(upload.name)) return bad("Chọn file PDF tối đa 25 MB");
    bytes = await upload.arrayBuffer();
  }

  const file = await saveFile(env, contract.tenant_id, `${contract.id}-${action}.pdf`, bytes);
  if (file instanceof Response) return file;
  const prior = action === "sign" ? contract.issued_pdf : action === "finish" ? contract.customer_pdf : null;
  if (prior?.sha256 === file.sha256) {
    await removeFile(env, file);
    return bad("Tệp trùng với bản trước. Hãy tải lên bản đã ký tiếp.");
  }

  const completedBy = action === "finish" ? auth.userId : null;
  const updated = await sql`
    UPDATE contracts SET status = ${step[1]}, revision = revision + 1,
      issued_pdf = CASE WHEN ${action} = 'fill' THEN ${JSON.stringify(file)}::jsonb ELSE issued_pdf END,
      customer_pdf = CASE WHEN ${action} = 'sign' THEN ${JSON.stringify(file)}::jsonb ELSE customer_pdf END,
      final_pdf = CASE WHEN ${action} = 'finish' THEN ${JSON.stringify(file)}::jsonb ELSE final_pdf END,
      completed_by = ${completedBy}, completed_at = CASE WHEN ${action} = 'finish' THEN now() END
    WHERE id = ${contract.id} AND tenant_id = ${contract.tenant_id}
      AND revision = ${contract.revision} AND status = ${step[0]}
      AND (NOT ${publicAccess} OR token_hash = ${tokenHash})
    RETURNING id
  `;
  if (!updated.length) {
    await removeFile(env, file);
    return conflict();
  }
  await logEvent(sql, contract.tenant_id, {
    action: `contract_${action}`, actor: auth?.userId, detail: { contract_id: contract.id, sha256: file.sha256 },
  });
  return result({ status: step[1] });
}

function page(rows, size) {
  const items = rows.slice(0, size);
  return { items, next: rows.length > size ? items.at(-1).id : null };
}

async function listContracts(sql, tenantId, params) {
  const customerId = params.get("customer_id") || "";
  const cursor = params.get("before") || "";
  const status = params.get("status") || "";
  const search = (params.get("q") || "").trim().slice(0, 120).replace(/[\\%_]/g, char => `\\${char}`);
  const like = `%${search}%`;
  const items = await sql`
    SELECT c.id, c.title, c.status, c.created_at, k.name AS customer_name
    FROM contracts c JOIN customers k ON k.id = c.customer_id AND k.tenant_id = c.tenant_id
    WHERE c.tenant_id = ${tenantId} AND (${customerId} = '' OR c.customer_id = ${customerId})
      AND (${status} = '' OR c.status = ${status})
      AND (${search} = '' OR c.title ILIKE ${like} OR c.id ILIKE ${like} OR k.name ILIKE ${like} OR k.phone ILIKE ${like})
      AND (${cursor} = '' OR (c.created_at, c.id) < (
        SELECT p.created_at, p.id FROM contracts p WHERE p.tenant_id = c.tenant_id AND p.id = ${cursor}))
    ORDER BY c.created_at DESC, c.id DESC LIMIT 26
  `;
  return result(page(items, 25));
}

async function createContract(sql, auth, request) {
  const body = await request.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  if (!title || title.length > 180 || typeof body.customer_id !== "string" || typeof body.template_id !== "string") {
    return bad("Chọn khách hàng, mẫu Word và nhập tên hợp đồng");
  }
  const id = `HD-${crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
  const link = await generateLinkToken();
  const [created] = await sql`
    INSERT INTO contracts (id, tenant_id, customer_id, template_id, title, token_hash, defaults)
    SELECT ${id}, k.tenant_id, k.id, t.id, ${title}, ${link.hash},
      COALESCE((SELECT jsonb_object_agg(key, value) FROM jsonb_each_text(jsonb_build_object(
        'ten_khach_hang', k.name, 'ho_ten', k.name, 'dia_chi', k.address,
        'so_dien_thoai', k.phone, 'email', k.email, 'ma_so_thue', k.tax_code
      )) WHERE t.fields ? key AND value IS NOT NULL), '{}'::jsonb)
    FROM customers k JOIN contract_templates t ON t.tenant_id = k.tenant_id AND t.id = ${body.template_id}
    WHERE k.id = ${body.customer_id} AND k.tenant_id = ${auth.tenantId}
    RETURNING id
  `;
  if (!created) return denied();
  await logEvent(sql, auth.tenantId, { action: "contract_create", actor: auth.userId, detail: { contract_id: id } });
  return result({ id, token: link.token }, 201);
}

async function createTemplate(sql, env, auth, request) {
  const form = await readForm(request, WORD_LIMIT + 64 * 1024);
  const file = form?.get("file");
  const name = String(form?.get("name") ?? "").trim();
  if (!file?.arrayBuffer || !/\.docx$/i.test(file.name) || file.size > WORD_LIMIT || !name || name.length > 180) {
    return bad("Nhập tên mẫu và chọn file .docx tối đa 5 MB");
  }
  const bytes = await file.arrayBuffer();
  const checked = inspectUpload(file.name, bytes);
  if (!checked.ok) return bad(checked.message);
  const inspected = await renderer(env, "inspect", file);
  if (!inspected.ok) return inspected;
  const { fields } = await inspected.json();
  if (!Array.isArray(fields) || !fields.length || fields.length > 40 ||
      fields.some(field => typeof field !== "string" || !/^[a-z][a-z0-9_]{0,47}$/.test(field) || field === "revision")) {
    return bad("Danh sách trường trong mẫu không hợp lệ. Tên revision được dành riêng.");
  }
  const stored = await saveFile(env, auth.tenantId, checked.fileName, bytes);
  if (stored instanceof Response) return stored;
  const id = crypto.randomUUID();
  await sql`
    INSERT INTO contract_templates (id, tenant_id, name, file, fields)
    VALUES (${id}, ${auth.tenantId}, ${name}, ${JSON.stringify(stored)}::jsonb, ${JSON.stringify(fields)}::jsonb)
  `;
  return result({ id, name, fields }, 201);
}

async function readForm(request, limit) {
  const size = Number(request.headers.get("Content-Length"));
  if (size > limit || !request.body) return null;
  let received = 0;
  const body = request.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > limit) controller.error(new Error("Upload exceeds limit"));
      else controller.enqueue(chunk);
    },
  }));
  return new Response(body, { headers: request.headers }).formData().catch(() => null);
}

async function renderer(env, action, file, fields) {
  if (!env.CONTRACT_RENDERER_URL || !env.CONTRACT_RENDERER_SECRET) {
    return errorJson("Dịch vụ xử lý mẫu hợp đồng chưa được cấu hình", 503);
  }
  const payload = new FormData();
  payload.append("file", file, "contract.docx");
  if (fields) payload.set("fields", JSON.stringify(fields));
  try {
    const multipart = new Response(payload);
    const response = await fetch(`${env.CONTRACT_RENDERER_URL.replace(/\/$/, "")}/${action}`, {
      method: "POST", body: await multipart.blob(), redirect: "manual",
      headers: {
        Authorization: `Bearer ${env.CONTRACT_RENDERER_SECRET}`,
        "Content-Type": multipart.headers.get("Content-Type"),
      },
      signal: AbortSignal.timeout(45000),
    });
    if (response.ok) return response;
    if (response.status === 422) {
      const data = await response.json().catch(() => ({}));
      return bad(data.error || "Kiểm tra lại mẫu Word");
    }
    console.warn("Contract renderer rejected request", action, response.status);
  } catch (error) {
    console.warn("Contract renderer request failed", action, error.name, error.message);
  }
  return errorJson("Không thể xử lý mẫu Word. Vui lòng thử lại.", 502);
}

async function saveFile(env, tenantId, name, bytes) {
  const checked = inspectUpload(name, bytes);
  if (!checked.ok) return bad(checked.message);
  const { cfg, ready } = documentStorage(env);
  if (!ready) return errorJson("Kho văn bản chưa được cấu hình", 503);
  const object_key = `contracts/${encodeURIComponent(tenantId)}/${crypto.randomUUID()}.${checked.ext}`;
  const sha256 = await digestHex(bytes);
  const response = await s3PutObject(cfg, object_key, bytes, checked.mime);
  if (!response.ok) return errorJson("Không thể lưu file hợp đồng", 502);
  return { object_key, sha256, mime_type: checked.mime, file_name: checked.fileName, size_bytes: bytes.byteLength };
}

async function removeFile(env, file) {
  await s3DeleteObject(documentStorage(env).cfg, file.object_key).catch(() => {});
}
