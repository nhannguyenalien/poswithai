import { decodeJwtPayload, getAuthHeaders, getToken } from "./auth.js";

export const isWorkingDraftId = id => /^[0-9a-f-]{36}$/i.test(id || "");

export function workingDraftPrefix() {
  const { tenantId, userId } = decodeJwtPayload(getToken() || "");
  if (!tenantId || !userId) throw new Error("Không xác định được tài khoản");
  return `pos:wholesale-work:${tenantId}:${userId}:`;
}

export function listWorkingDrafts(prefix) {
  const drafts = [];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    if (!isWorkingDraftId(id)) continue;
    try {
      const draft = JSON.parse(localStorage.getItem(key));
      if (draft?.form && Number.isFinite(draft.savedAt)) drafts.push({ ...draft, id });
    } catch {
      // Bản ghi lỗi không cản việc mở các toa khác.
    }
  }
  return drafts.sort((a, b) => b.savedAt - a.savedAt);
}

const endpoint = "/api/orders/working-drafts";

export async function workingDraftRequest(id, mutation) {
  const body = mutation && JSON.stringify(mutation);
  const response = await fetch(id ? `${endpoint}?id=${encodeURIComponent(id)}` : endpoint, {
    method: mutation ? "PUT" : "GET",
    headers: getAuthHeaders(),
    cache: "no-store",
    ...(mutation && { body, keepalive: new TextEncoder().encode(body).length < 60_000 }),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.message || "Không đồng bộ được toa"), { status: response.status });
  return result;
}

// Giữ yêu cầu đã gửi trong bản sao cục bộ để có thể thử lại đúng phiên bản
// nếu máy chủ đã lưu nhưng kết nối mất trước khi nhận phản hồi.
export async function syncWorkingDraft(prefix, id) {
  const key = prefix + id;
  let record = JSON.parse(localStorage.getItem(key));
  while (record && (!record.revision || record.pending)) {
    if (workingDraftPrefix() !== prefix) return null;
    const sending = record.sending || {
      revision: crypto.randomUUID(), previous: record.revision || null, form: record.form,
    };
    localStorage.setItem(key, JSON.stringify({ ...record, pending: true, sending }));
    const saved = await workingDraftRequest(id, sending);
    if (workingDraftPrefix() !== prefix) return null;
    record = JSON.parse(localStorage.getItem(key));
    if (record?.sending?.revision !== sending.revision) return record;
    const { sending: _, ...latest } = record;
    record = JSON.stringify(latest.form) === JSON.stringify(sending.form)
      ? saved : { ...latest, revision: saved.revision, pending: true };
    localStorage.setItem(key, JSON.stringify(record));
  }
  return record;
}
