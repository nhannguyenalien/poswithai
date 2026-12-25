import { reply } from "./boards.js";
import { errorJson } from "../../_db.js";
// Only operators configure remote destinations. Browser input selects a source by index.
export function feeds(env) {
  const list = JSON.parse(env.GOLD_SOURCES || "[]");
  return list.filter((x) => x.enabled !== false);
}
export async function reference(env, auth, body) {
  try {
    const chat = body.action === "chat";
    const source = feeds(env)[Number(body.index)];
    const url = chat ? env.GOLD_CHAT_URL : source?.api_url || source?.url;
    if (!url?.startsWith("https://"))
      return errorJson("Chưa cấu hình nguồn trên máy chủ", 422);
    const text = String(body.text || "").trim();
    if (chat && (!text || text.length > 1000))
      return errorJson("Nhập tối đa 1000 ký tự", 422);
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      ...(chat
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chatInput: text,
              userId: auth.tenantId + "/" + auth.userId,
              plan: "pos",
            }),
          }
        : { headers: source.headers || {} }),
    });
    if (!res.ok) throw Error();
    if (chat) {
      const v = await res.json();
      return reply({
        answer: (Array.isArray(v) ? v[0] : v)?.output || "Chưa có trả lời",
      });
    }
    const {
      type,
      data_path,
      mapping,
      row_selector,
      name_selector,
      buy_selector,
      sell_selector,
      transform,
      unit,
      include,
      exclude,
    } = source;
    const raw = await res.text();
    if (raw.length > 2000000) throw Error();
    return reply({
      raw,
      config: {
        type,
        data_path,
        mapping,
        row_selector,
        name_selector,
        buy_selector,
        sell_selector,
        transform,
        unit,
        include,
        exclude,
      },
    });
  } catch {
    return errorJson("Không tải được nguồn tham khảo", 502);
  }
}
