import { getDb, json, errorJson, handleOptions } from "../_db.js";
import { requireAuth, requirePermission, sha256Hex } from "../_auth.js";
import { digestHex, documentStorage, generateLinkToken, hasDigitalSignature, inspectUpload, logEvent, streamDocument } from "../_documents.js";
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
  const intake = params.get("access") === "intake";
  const publicAccess = intake || params.get("access") === "customer";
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

  if (intake) return openIntake(sql, tokenHash, method, action, request);

  if (!publicAccess && !id) {
    if (method === "GET" && action === "templates") {
      const cursor = params.get("before") || "";
      const items = await sql`
        SELECT t.id, t.name, t.intake_token_hash IS NOT NULL AS shared FROM contract_templates t
        WHERE t.tenant_id = ${auth.tenantId}
          AND (${cursor} = '' OR (t.created_at, t.id) < (
            SELECT p.created_at, p.id FROM contract_templates p WHERE p.tenant_id = t.tenant_id AND p.id = ${cursor}))
        ORDER BY t.created_at DESC, t.id DESC LIMIT 51
      `;
      return result(page(items, 50));
    }
    if (method === "GET") return listContracts(sql, auth.tenantId, params);
    if (action === "template") return createTemplate(sql, env, auth, request);
    if (["intake_share", "intake_revoke", "intake_copy"].includes(action)) {
      const body = await readForm(request, 8192);
      const templateId = String(body?.get("template_id") ?? "");
      if (action === "intake_copy") {
        const [template] = await sql`
          SELECT intake_nonce, intake_token_hash FROM contract_templates
          WHERE tenant_id = ${auth.tenantId} AND id = ${templateId}
        `;
        if (!template?.intake_nonce) return denied();
        const token = await intakeToken(env, auth.tenantId, templateId, template.intake_nonce);
        if (await sha256Hex(token) !== template.intake_token_hash) return conflict();
        return result({ token });
      }

      const nonce = action === "intake_share" ? crypto.randomUUID() : null;
      const token = nonce ? await intakeToken(env, auth.tenantId, templateId, nonce) : null;
      const [template] = await sql`
        UPDATE contract_templates SET intake_nonce = ${nonce}, intake_token_hash = ${token ? await sha256Hex(token) : null}
        WHERE tenant_id = ${auth.tenantId} AND id = ${templateId}
        RETURNING id
      `;
      if (!template) return denied();
      await logEvent(sql, auth.tenantId, { action, actor: auth.userId, detail: { template_id: template.id } });
      return result({ token });
    }
    if (action === "create") return createContract(sql, auth, request);
    return bad("Thao tác không hợp lệ");
  }

  const [contract] = await sql`
    SELECT c.*, t.fields, t.file AS template_file, t.name AS template_name, COALESCE(k.name, c.submitted_name) AS customer_name
    FROM contracts c
    JOIN contract_templates t ON t.id = c.template_id AND t.tenant_id = c.tenant_id
    LEFT JOIN customers k ON k.id = c.customer_id AND k.tenant_id = c.tenant_id
    WHERE (${publicAccess} AND c.token_hash = ${tokenHash})
       OR (NOT ${publicAccess} AND c.tenant_id = ${auth?.tenantId ?? null} AND c.id = ${id})
  `;
  if (!contract) return denied();

  if (method === "GET") {
    if (action === "file") {
      const archiveIndex = params.get("archive");
      if (archiveIndex !== null && (publicAccess || !/^\d+$/.test(archiveIndex))) return denied();
      const source = archiveIndex === null ? contract : contract.versions[Number(archiveIndex)];
      if (!source) return denied();
      const files = { docx: source.issued_docx, issued: source.issued_pdf, customer: source.customer_pdf, final: source.final_pdf };
      const file = Object.hasOwn(files, params.get("version")) && files[params.get("version")];
      return file ? streamDocument(env, file) : denied();
    }
    const { title, status, fields, revision, customer_name, template_name } = contract;
    return result({
      id: contract.id, title, status, fields, revision, template_name,
      customer_name: publicAccess ? contract.submitted_name || customer_name : customer_name,
      submitted_name: contract.submitted_name,
      submitted_tax_code: contract.submitted_tax_code,
      ...(!publicAccess && {
        customer_id: contract.customer_id,
        candidates: contract.submitted_name && !contract.customer_id && ["awaiting_shop", "complete"].includes(status) ? await matchCustomers(sql, contract) : [],
        archives: contract.versions.map(({ revision, issued_docx, issued_pdf, customer_pdf }) => ({
          revision, files: { docx: !!issued_docx, issued: !!issued_pdf, customer: !!customer_pdf },
        })),
      }),
      shared: Boolean(contract.token_hash),
      defaults: status === "editing" ? contract.defaults : {},
      files: { docx: !!contract.issued_docx, issued: !!contract.issued_pdf, customer: !!contract.customer_pdf, final: !!contract.final_pdf },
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

  if (!publicAccess && action === "link_customer") {
    const form = await readForm(request, 8192);
    const customerId = String(form?.get("customer_id") ?? "");
    if (!contract.submitted_name || contract.status === "editing" || !customerId || form.get("revision") !== String(contract.revision)) return conflict();
    const [updated] = await sql`
      UPDATE contracts c SET customer_id = k.id, revision = c.revision + 1
      FROM customers k
      WHERE c.id = ${contract.id} AND c.tenant_id = ${auth.tenantId} AND c.revision = ${contract.revision}
        AND k.tenant_id = c.tenant_id AND k.id = ${customerId}
      RETURNING c.id
    `;
    if (!updated) return conflict();
    await logEvent(sql, auth.tenantId, {
      action: "contract_link_customer", actor: auth.userId, detail: { contract_id: contract.id, customer_id: customerId },
    });
    return result({ ok: true });
  }

  if (action === "revise") {
    if (contract.status !== "awaiting_customer" && (publicAccess || contract.status !== "awaiting_shop")) return conflict();
    const form = await readForm(request, 8192);
    if (form?.get("revision") !== String(contract.revision)) return conflict();
    const [updated] = await sql`
      UPDATE contracts SET status = 'editing', revision = revision + 1,
        versions = versions || jsonb_build_array(jsonb_build_object(
          'revision', revision, 'issued_docx', issued_docx, 'issued_pdf', issued_pdf, 'customer_pdf', customer_pdf
        )), issued_docx = NULL, issued_pdf = NULL, customer_pdf = NULL
      WHERE id = ${contract.id} AND tenant_id = ${contract.tenant_id} AND revision = ${contract.revision}
        AND (NOT ${publicAccess} OR token_hash = ${tokenHash})
      RETURNING id
    `;
    if (!updated) return conflict();
    await logEvent(sql, contract.tenant_id, { action: "contract_revise", actor: auth?.userId, detail: { contract_id: contract.id } });
    return result({ status: "editing" });
  }

  const transition = publicAccess
    ? { fill: ["editing", "awaiting_customer"], sign: ["awaiting_customer", "awaiting_shop"] }
    : { fill: ["editing", "awaiting_customer"], finish: ["awaiting_shop", "complete"] };
  const step = Object.hasOwn(transition, action) && transition[action];
  if (!step || contract.status !== step[0]) return conflict();

  const form = await readForm(request, action === "fill" ? 128 * 1024 : PDF_LIMIT + 256 * 1024);
  if (!form) return bad("Dữ liệu gửi lên không hợp lệ hoặc vượt quá dung lượng");
  if (form.get("revision") !== String(contract.revision)) return conflict();

  let bytes;
  let docx = null;
  let values = contract.defaults;
  let submittedName = contract.submitted_name;
  let submittedTaxCode = contract.submitted_tax_code;
  if (action === "fill") {
    values = {};
    for (const field of contract.fields) {
      const value = String(form.get(field) ?? "").trim();
      if (!value || value.length > 500 || /[\u0000-\u001f\u007f]/.test(value)) return bad(`Kiểm tra lại mục ${field}`);
      values[field] = value;
    }
    if (submittedName) {
      const identity = intakeIdentity(form,
        values.ten_doanh_nghiep || values.ten_khach_hang || values.ho_ten, values.ma_so_thue);
      if (!identity) return bad("Kiểm tra tên khách hàng và mã số thuế");
      submittedName = identity.name;
      submittedTaxCode = identity.tax;
    }
    const source = await streamDocument(env, contract.template_file);
    if (!source.ok) return source;
    const rendered = await renderer(env, "package", await source.blob(), values);
    if (!rendered.ok) return rendered;
    const files = await rendered.formData().catch(() => null);
    const pdf = files?.get("pdf");
    const word = files?.get("docx");
    if (!pdf?.arrayBuffer || !word?.arrayBuffer) return errorJson("Dịch vụ không trả đủ bản Word và PDF", 502);
    bytes = await pdf.arrayBuffer();
    docx = await saveFile(env, contract.tenant_id, `${contract.id}.docx`, await word.arrayBuffer());
    if (docx instanceof Response) return docx;
  } else {
    if (action === "finish" && form.get("verified") !== "yes") return bad("Cần xác nhận đã kiểm tra chữ ký hai bên");
    const upload = form.get("file");
    if (!upload?.arrayBuffer || upload.size > PDF_LIMIT || !/\.pdf$/i.test(upload.name)) return bad("Chọn file PDF tối đa 25 MB");
    bytes = await upload.arrayBuffer();
    if (!hasDigitalSignature(bytes)) return bad("Không tìm thấy chữ ký số trong PDF đã tải lên");
  }

  const file = await saveFile(env, contract.tenant_id, `${contract.id}-${action}.pdf`, bytes);
  if (file instanceof Response) {
    if (docx) await removeFile(env, docx);
    return file;
  }
  const prior = action === "sign" ? contract.issued_pdf : action === "finish" ? contract.customer_pdf : null;
  if (prior?.sha256 === file.sha256) {
    await removeFile(env, file);
    return bad("Tệp trùng với bản trước. Hãy tải lên bản đã ký tiếp.");
  }

  const completedBy = action === "finish" ? auth.userId : null;
  const updated = await sql`
    UPDATE contracts SET status = ${step[1]}, revision = revision + 1,
      defaults = ${JSON.stringify(values)}::jsonb,
      customer_id = CASE WHEN submitted_name IS DISTINCT FROM ${submittedName}
        OR submitted_tax_code IS DISTINCT FROM ${submittedTaxCode} THEN NULL ELSE customer_id END,
      submitted_name = ${submittedName}, submitted_tax_code = ${submittedTaxCode},
      issued_docx = CASE WHEN ${action} = 'fill' THEN ${JSON.stringify(docx)}::jsonb ELSE issued_docx END,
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
    if (docx) await removeFile(env, docx);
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
    SELECT c.id, c.title, c.status, c.created_at, COALESCE(k.name, c.submitted_name) AS customer_name
    FROM contracts c LEFT JOIN customers k ON k.id = c.customer_id AND k.tenant_id = c.tenant_id
    WHERE c.tenant_id = ${tenantId} AND (${customerId} = '' OR c.customer_id = ${customerId})
      AND (${status} = '' OR c.status = ${status})
      AND (${search} = '' OR c.title ILIKE ${like} OR c.id ILIKE ${like} OR c.submitted_name ILIKE ${like} OR c.submitted_tax_code ILIKE ${like} OR k.name ILIKE ${like} OR k.phone ILIKE ${like})
      AND (${cursor} = '' OR (c.created_at, c.id) < (
        SELECT p.created_at, p.id FROM contracts p WHERE p.tenant_id = c.tenant_id AND p.id = ${cursor}))
    ORDER BY c.created_at DESC, c.id DESC LIMIT 26
  `;
  return result(page(items, 25));
}

async function intakeToken(env, tenantId, templateId, nonce) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const data = encoder.encode(JSON.stringify(["contract-intake", tenantId, templateId, nonce]));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
  return `dl_${Array.from(signature.slice(0, 24), byte => byte.toString(16).padStart(2, "0")).join("")}`;
}

function intakeIdentity(form, fieldName, fieldTax) {
  const name = String(fieldName ?? form?.get("__name") ?? "").trim();
  const rawTax = String(fieldTax ?? form?.get("__tax") ?? "").trim();
  const tax = rawTax.replace(/[-\s]/g, "");
  if (!name || name.length > 180 || /[\u0000-\u001f\u007f]/.test(name) || rawTax.length > 24 ||
      (tax && !/^(?:\d{10}|\d{13})$/.test(tax))) return null;
  return { name, tax: tax || null };
}

async function openIntake(sql, tokenHash, method, action, request) {
  if (method === "GET") {
    const [template] = await sql`SELECT name FROM contract_templates WHERE intake_token_hash = ${tokenHash}`;
    return template ? result(template) : denied();
  }
  if (action !== "start") return bad("Thao tác không hợp lệ");
  const identity = intakeIdentity(await readForm(request, 8192));
  if (!identity) return bad("Nhập tên khách hàng và kiểm tra mã số thuế");
  const id = `HD-${crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
  const link = await generateLinkToken();
  const [created] = await sql`
    INSERT INTO contracts (id, tenant_id, template_id, title, token_hash, defaults, submitted_name, submitted_tax_code)
    SELECT ${id}, t.tenant_id, t.id, t.name, ${link.hash},
      COALESCE((SELECT jsonb_object_agg(key, value) FROM jsonb_each_text(jsonb_build_object(
        'ten_doanh_nghiep', ${identity.name}::text, 'ten_khach_hang', ${identity.name}::text, 'ho_ten', ${identity.name}::text,
        'ma_so_thue', ${identity.tax}::text
      )) WHERE t.fields ? key AND value IS NOT NULL), '{}'::jsonb),
      ${identity.name}, ${identity.tax}
    FROM contract_templates t WHERE t.intake_token_hash = ${tokenHash} FOR SHARE OF t
    RETURNING id
  `;
  return created ? result({ token: link.token }, 201) : denied();
}

async function matchCustomers(sql, contract) {
  return sql`
    SELECT k.id, k.name, k.tax_code, k.phone,
      COALESCE(regexp_replace(k.tax_code, '[^0-9]', '', 'g') = ${contract.submitted_tax_code}, false) AS exact_tax
    FROM customers k
    WHERE k.tenant_id = ${contract.tenant_id}
      AND (regexp_replace(k.tax_code, '[^0-9]', '', 'g') = ${contract.submitted_tax_code}
        OR contract_match_name(k.name) % contract_match_name(${contract.submitted_name}))
    ORDER BY exact_tax DESC, similarity(contract_match_name(k.name), contract_match_name(${contract.submitted_name})) DESC, k.id
    LIMIT 5
  `;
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
