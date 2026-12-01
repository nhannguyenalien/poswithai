// Label templates: the built-in standard tag, the data a label shows, and the renderer
// shared by the print page and the designer. Positions and sizes are millimetres, font sizes pt.
// A shop's own templates use the same shape and are stored in its settings.
import { formatLegacyWeight } from './legacy-label-layout.js?v=20261201a';
import { legacyLabelProduct } from './legacy-label-product.js?v=20261201a';

export const PX_PER_MM = 96 / 25.4;
export const DEFAULT_FONT = "'Times New Roman', Times, serif";
const BARCODE_FORMATS = { C128: 'CODE128', C128A: 'CODE128A', C128B: 'CODE128B', C128C: 'CODE128C', C39: 'CODE39', EAN13: 'EAN13', EAN8: 'EAN8', UPCA: 'UPC', I25: 'ITF' };

// ── Standard tag 85×16 mm ─────────────────────────────────────
// The "weight" fields reproduce the old POS tag. Goods sold per piece have no weight,
// so their left face shows a QR code of the product code beside the name and price.
const field = (type, x, y, w, h, fs, extra = {}) => ({ type, x, y, w, h, fs, bold: false, italic: false, align: 'left', ...extra });
const STANDARD_FIELDS = [
  field('product_name', 0.5, 0.7, 27.4, 2.3, 5.4, { when: 'weight', align: 'center', weight: 600 }),
  field('weight_total', 0.5, 3.5, 14.5, 2.2, 5.4, { when: 'weight', prefix: 'KLT: ', weight: 600 }),
  field('weight_stone', 15, 3.5, 12.5, 2.2, 5.4, { when: 'weight', prefix: 'H: ', weight: 600 }),
  field('gold_age', 0.5, 6, 14.5, 2.25, 5.4, { when: 'weight', prefix: 'HLV: ', weight: 600 }),
  field('brand_symbol', 15, 6, 12.5, 2.2, 5.4, { when: 'weight', prefix: 'KH: ', empty: '*', weight: 600 }),
  field('divider', 0.5, 8.5, 25, 0.5, 0, { when: 'weight', isDivider: true, thickness: 0.1 }),
  field('weight_gold', 0.5, 9, 27, 2.77, 6.4, { when: 'weight', prefix: 'KLV: ', weight: 750 }),
  field('wage', 0.45, 11.91, 27, 2.22, 5.4, { when: 'weight', prefix: 'Giá công: ', weight: 600 }),
  field('custom_text', 0.5, 14.21, 27, 1.6, 4.15, { when: 'weight', customText: 'Xuất xứ: Việt Nam', weight: 750 }),

  field('qr', 0.8, 2.2, 11.6, 11.6, 0, { when: 'piece', isQr: true }),
  field('product_name', 13.3, 2.1, 13.7, 4.7, 5.4, { when: 'piece', lines: 2, weight: 600 }),
  field('wage', 13.3, 7.5, 13.7, 3.4, 7.8, { when: 'piece', fit: true, weight: 750 }),
  field('custom_text', 13.3, 11.9, 13.7, 1.6, 4.15, { when: 'piece', fit: true, customText: 'Xuất xứ: Việt Nam', weight: 750 }),
  field('brand_symbol', 13.3, 13.8, 13.7, 1.6, 4.15, { when: 'piece', fit: true, prefix: 'KH: ', weight: 750 }),

  field('shop_name', 28, 1, 29, 2, 4.47, { align: 'center', weight: 600, lineHeight: 1.21 }),
  field('shop_address', 28, 2.8, 29, 3.85, 4.22, { lines: 2, weight: 750, lineHeight: 1.286 }),
  field('producer_line', 28, 6.5, 35, 1.4, 4.47, { weight: 600, lineHeight: 0.857, spill: true }),
  field('brand_standard', 30.93, 8, 27.79, 2.1, 4.15, { align: 'center', prefix: 'TCCS: ', weight: 600 }),
  field('barcode', 28, 10, 27.94, 5.7, 4, { isBarcode: true, compact: true }),
];

export function standardTemplate() {
  return {
    name: 'Mẫu chuẩn 85×16', lw: 85, lh: 16, paper: 'roll', flush: true,
    font: "'Noto Sans', Arial, sans-serif",
    fields: STANDARD_FIELDS.map((f, i) => ({ id: 'f' + (i + 1), ...f })),
  };
}

// ── Data ──────────────────────────────────────────────────────
const dong = (value, locale, unit) => (Number(value) ? Number(value).toLocaleString(locale) + unit : '');

export function labelData({ product, variant, legacy, settings = {} }) {
  const label = legacyLabelProduct({ product, variant, legacy });
  const hasWeight = label.weight > 0;
  const shopName = settings.legacy_shop_name || settings.shop_name || '';
  const shopAddress = settings.legacy_shop_address || settings.shop_address || '';
  const producer = label.producer || shopName;
  const producerAddress = label.producer_address || shopAddress;
  const silverNet = Number(variant.silver_net || 0);
  return {
    hasWeight,
    product_name: label.name,
    sku: variant.sku || product.sku || '',
    barcode: label.barcode,
    barcode_type: label.barcode_type,
    price: Number(variant.price || 0).toLocaleString('vi-VN') + ' đ',
    wage: dong(label.making_fee, 'en-US', ' ₫'),
    gold_type: variant.gold_type_name || '',
    net_weight: variant.gold_net ? variant.gold_net + ' chỉ' : silverNet ? silverNet + ' g' : '',
    making_fee: dong(variant.gold_making_fee, 'vi-VN', ' đ'),
    weight_total: hasWeight ? formatLegacyWeight(label.weight) : '',
    weight_stone: hasWeight ? formatLegacyWeight(label.seed_weight) : '',
    weight_gold: hasWeight ? formatLegacyWeight(label.weight - Number(label.seed_weight || 0)) : '',
    gold_age: String(label.golden_age || ''),
    brand_name: label.producer || '',
    brand_symbol: label.description || '',
    brand_standard: label.basic || '',
    brand_address: label.producer_address || '',
    shop_name: shopName,
    shop_address: shopAddress,
    shop_phone: settings.shop_phone || '',
    producer_line: producer ? 'NSX: ' + producer + (producerAddress ? ' | ĐC: ' + producerAddress : '') : '',
  };
}

export const isVisible = (f, data) => !(f.when === 'weight' && !data.hasWeight) && !(f.when === 'piece' && data.hasWeight);

// A field with no value is left out, unless it defines what to show instead.
export function fieldText(f, data) {
  const value = f.type === 'custom_text' ? f.customText : data[f.type];
  const shown = value || f.empty || '';
  return shown ? (f.prefix || '') + shown : '';
}

// ── Rendering ─────────────────────────────────────────────────
const SVG = 'http://www.w3.org/2000/svg';

function drawQr(box, value, qrcode, doc) {
  const qr = qrcode(0, 'M');
  qr.addData(value);
  qr.make();
  const count = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${count} ${count}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.style.cssText = 'display:block;width:100%;height:100%';
  const path = doc.createElementNS(SVG, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  box.append(svg);
}

function drawBarcode(box, f, data, font, JsBarcode, doc) {
  const svg = doc.createElementNS(SVG, 'svg');
  const format = BARCODE_FORMATS[data.barcode_type] || data.barcode_type || 'CODE128';
  box.append(svg);
  if (f.compact) {
    // Natural size (1 px modules), scaled down only when the code is wider than the field.
    JsBarcode(svg, data.barcode, { format, width: 1, height: 16, displayValue: false, margin: 0 });
    svg.style.cssText = 'display:block;max-width:100%;margin:0 auto';
    if (f.fs > 0) {
      const caption = doc.createElement('div');
      caption.textContent = data.barcode;
      caption.style.cssText = `text-align:center;line-height:1;font-size:${f.fs}pt;font-weight:750`;
      caption.style.fontFamily = font;
      box.append(caption);
    }
  } else {
    JsBarcode(svg, data.barcode, { format, width: 1.4, height: f.h * PX_PER_MM - 8, displayValue: f.fs > 0, fontSize: 8, margin: 0 });
    svg.style.cssText = 'display:block;width:100%;height:100%';
  }
}

// The content of one field, filling a box of the field's size. Returns null when it shows nothing.
export function renderFieldContent(f, data, template, libs, doc = document) {
  const box = doc.createElement('div');
  box.style.cssText = `width:${f.w}mm;height:${f.h}mm;box-sizing:border-box;color:#000`;
  if (f.isDivider) {
    box.style.borderTop = (f.thickness ? f.thickness + 'mm' : '1px') + ' solid #000';
    return box;
  }
  if (f.isQr) {
    if (!data.barcode) return null;
    drawQr(box, String(data.barcode), libs.qrcode, doc);
    return box;
  }
  if (f.isBarcode) {
    if (!data.barcode) return null;
    // A code the symbology rejects leaves this field blank instead of stopping the whole print.
    try { drawBarcode(box, f, data, template.font || DEFAULT_FONT, libs.JsBarcode, doc); } catch (err) { console.warn('barcode:', err?.message || err); }
    return box;
  }
  const text = fieldText(f, data);
  if (!text) return null;
  const flush = !!template.flush;   // text starts at the top-left corner of its box
  const justify = f.align === 'center' ? 'center' : f.align === 'right' ? 'flex-end' : 'flex-start';
  Object.assign(box.style, {
    fontFamily: template.font || DEFAULT_FONT,
    fontSize: f.fs + 'pt',
    fontWeight: String(f.weight || (f.bold ? 'bold' : 'normal')),
    fontStyle: f.italic ? 'italic' : 'normal',
    lineHeight: String(f.lineHeight || (flush ? 1.1 : 'normal')),
    textAlign: f.align || 'left',
    overflow: f.spill ? 'visible' : 'hidden',
  });
  const span = doc.createElement('span');
  span.textContent = text;
  if (f.lines > 1) {
    span.style.cssText = `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${f.lines};overflow:hidden`;
  } else {
    span.style.cssText = `display:block;white-space:nowrap;overflow:${f.spill ? 'visible' : 'hidden'};text-overflow:ellipsis`;
  }
  if (f.fit) span.dataset.fit = '';
  if (!flush) {
    Object.assign(box.style, { display: 'flex', alignItems: 'center', justifyContent: justify, padding: '0 1mm' });
    span.style.maxWidth = '100%';
  }
  box.append(span);
  return box;
}

export function renderLabel(template, data, libs, doc = document) {
  const label = doc.createElement('div');
  label.className = 'tpl-label';
  label.style.cssText = `position:relative;width:${template.lw || 80}mm;height:${template.lh || 50}mm;overflow:hidden;background:#fff;box-sizing:border-box`;
  for (const f of template.fields) {
    if (!isVisible(f, data)) continue;
    const content = renderFieldContent(f, data, template, libs, doc);
    if (!content) continue;
    const slot = doc.createElement('div');
    slot.style.cssText = `position:absolute;left:${f.x}mm;top:${f.y}mm`;
    slot.append(content);
    label.append(slot);
  }
  return label;
}

// Shrinks "fit" texts until they are no wider than their box. Call once the labels are in the page.
export function fitText(root) {
  for (const span of root.querySelectorAll('[data-fit]')) {
    const box = span.parentElement;
    let size = parseFloat(box.style.fontSize);
    while (span.scrollWidth > span.clientWidth && size > 3) {
      size -= 0.2;
      box.style.fontSize = size + 'pt';
    }
  }
}
