// functions/_modules/gold/order-pricing.js
// Logic validate & tính tổng quy đổi vàng 99 cho đơn hàng thuộc module Vàng.
// Đơn hàng POS mặc định không sử dụng quy đổi vàng sẽ bỏ qua hoàn toàn nhánh này.
import { isGoldConversionValid, normalizeGoldConversion99, roundGold99 } from "../../../public/js/wholesale-math.js";
import { validateDecimalString, validateInteger } from "../../_validation.js";

export function validateGoldOrderFields({
  gold_price_99 = 0,
  gold_sold_99 = 0,
  gold_bought_99 = 0,
  gold_to_money_99 = 0,
  old_gold_debt_99 = 0,
  trade_in_total = 0,
  making_fee_total = 0,
}) {
  const errors = [];
  for (const [field, value, min] of [
    ["gold_price_99", gold_price_99, 0],
    ["gold_sold_99", gold_sold_99, 0],
    ["gold_bought_99", gold_bought_99, 0],
    ["gold_to_money_99", gold_to_money_99, null],
    ["old_gold_debt_99", old_gold_debt_99, null],
  ]) {
    const fieldError = validateDecimalString(value, field, { min, scale: 6 });
    if (fieldError) errors.push(fieldError);
  }
  for (const [field, value, min] of [
    ["trade_in_total", trade_in_total, 0],
    ["making_fee_total", making_fee_total, 0],
  ]) {
    const fieldError = validateInteger(value, field, { min });
    if (fieldError) errors.push(fieldError);
  }
  return errors;
}

export function hasGoldOrderActivity({ gold_sold_99 = 0, gold_bought_99 = 0, gold_to_money_99 = 0 }) {
  return Number(gold_sold_99) > 0 || Number(gold_bought_99) > 0 || Number(gold_to_money_99) !== 0;
}

/**
 * Tính tổng tiền + nợ vàng 99 cho đơn có giao dịch quy đổi vàng 99.
 * Trả về { ok: true, total, goldDebt99, goldMoneyValue, goldToMoney99 }
 * hoặc { ok: false, status, code, message }.
 */
export function computeGoldOrderTotals({
  subtotal,
  discount = 0,
  gold_price_99 = 0,
  gold_sold_99 = 0,
  gold_bought_99 = 0,
  gold_to_money_99 = 0,
  old_gold_debt_99 = 0,
}) {
  const goldRemaining99 = gold_sold_99 - gold_bought_99;
  const normalizedConversion = [gold_sold_99, gold_bought_99, gold_to_money_99, old_gold_debt_99]
    .every(v => Number.isFinite(Number(v)))
    ? normalizeGoldConversion99(gold_sold_99, gold_bought_99, gold_to_money_99, old_gold_debt_99)
    : NaN;
  const goldConversion = Number(normalizedConversion);
  if (!isGoldConversionValid(gold_sold_99, gold_bought_99, goldConversion, old_gold_debt_99)) {
    return {
      ok: false,
      status: 422,
      code: "INVALID_GOLD_CONVERSION",
      message: "Số vàng quy ra tiền phải cùng chiều và không vượt phần vàng còn lại sau khi bù nợ cũ",
    };
  }
  if (goldConversion !== 0 && Number(gold_price_99) <= 0) {
    return {
      ok: false,
      status: 422,
      code: "INVALID_GOLD_PRICE",
      message: "Cần nhập giá vàng 99/chỉ để quy ra tiền",
    };
  }
  const goldDebt99 = roundGold99(goldRemaining99 - goldConversion);
  const goldMoneyValue = Math.round(normalizedConversion * gold_price_99);
  const total = subtotal + goldMoneyValue - discount;
  return {
    ok: true,
    total,
    goldDebt99,
    goldMoneyValue,
    goldToMoney99: normalizedConversion,
  };
}
