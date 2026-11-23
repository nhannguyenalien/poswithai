// Nén ảnh ngay trên máy người gửi (điện thoại) trước khi tải lên:
// ảnh chụp 2–5 MB → khoảng 200–300 KB, vẫn đọc rõ chữ trên giấy tờ.
// Giúp kho lưu trữ nhẹ, tải lên nhanh trên 4G, và không tốn CPU của server.
export const IMAGE_TARGET_BYTES = 300 * 1024;
const MAX_EDGE = 1800;   // cạnh dài tối đa ban đầu (đủ rõ chữ nhỏ trên CCCD/hoá đơn)
const MIN_EDGE = 1000;   // không thu nhỏ quá mức này dù ảnh vẫn lớn
const Q_HIGH = 0.85;
const Q_LOW = 0.45;

const IMAGE_MIME = /^image\/(jpeg|png|webp|heic|heif)$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif)$/i;

export function isCompressible(file) {
  return IMAGE_MIME.test(file.type) || IMAGE_EXT.test(file.name);
}

async function decode(file) {
  if (window.createImageBitmap) {
    // "from-image": xoay đúng chiều theo EXIF (ảnh chụp dọc không bị nằm ngang)
    try { const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); return { source: bmp, width: bmp.width, height: bmp.height }; }
    catch { /* thử cách dự phòng */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight };
  } finally { URL.revokeObjectURL(url); }
}

const toBlob = (canvas, quality) => new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));

function drawAt(decoded, scale) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(decoded.width * scale));
  canvas.height = Math.max(1, Math.round(decoded.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";                       // PNG trong suốt → nền trắng (JPEG không có kênh alpha)
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * @returns {Promise<{ file: File, changed: boolean, error?: "decode" }>}
 * File không phải ảnh (PDF, Word, Excel) và ảnh đã nhẹ sẵn được giữ nguyên.
 */
export async function compressImage(file, { targetBytes = IMAGE_TARGET_BYTES } = {}) {
  if (!isCompressible(file)) return { file, changed: false };
  let decoded;
  try { decoded = await decode(file); } catch { return { file, changed: false, error: "decode" }; }

  const longEdge = Math.max(decoded.width, decoded.height);
  const isJpeg = /jpe?g/i.test(file.type) || /\.jpe?g$/i.test(file.name);
  if (isJpeg && file.size <= targetBytes && longEdge <= MAX_EDGE) { decoded.source.close?.(); return { file, changed: false }; }

  let scale = Math.min(1, MAX_EDGE / longEdge);
  let best = null;
  for (;;) {
    const canvas = drawAt(decoded, scale);
    const high = await toBlob(canvas, Q_HIGH);
    if (high && high.size <= targetBytes) { best = high; break; }
    const low = await toBlob(canvas, Q_LOW);
    if (low && low.size <= targetBytes) {
      // Tìm chất lượng cao nhất mà vẫn ≤ mục tiêu (chia đôi 5 lần là đủ chính xác)
      let lo = Q_LOW, hi = Q_HIGH; best = low;
      for (let i = 0; i < 5; i++) {
        const mid = (lo + hi) / 2;
        const blob = await toBlob(canvas, mid);
        if (blob && blob.size <= targetBytes) { best = blob; lo = mid; } else hi = mid;
      }
      break;
    }
    // Chất lượng thấp nhất vẫn quá nặng: thu nhỏ kích thước rồi thử lại, tới mức tối thiểu.
    if (Math.max(canvas.width, canvas.height) * 0.85 < MIN_EDGE) { best = low || high; break; }
    scale *= 0.85;
  }
  decoded.source.close?.();

  if (!best) return { file, changed: false, error: "decode" };
  if (isJpeg && best.size >= file.size) return { file, changed: false };   // không để file nén lại nặng hơn bản gốc
  const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
  return { file: new File([best], name, { type: "image/jpeg", lastModified: file.lastModified }), changed: true };
}
