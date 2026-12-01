import test from "node:test";
import assert from "node:assert/strict";
import { customerToken, findCustomerByToken, isCustomerToken, parseCustomerToken } from "../functions/_customer-link.js";

const SECRET = "test-secret";
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
// Giả lập truy vấn: trả về khách hàng theo id kèm số phiên bản hiện tại.
const database = (version, tenant = "shop-1") => async (_strings, _key, id) =>
  id === ID || id === "KH cũ/01" ? [{ customer_id: id, tenant_id: tenant, customer_name: "An", version }] : [];

test("a customer link is stable, short and resolves to that customer", async () => {
  const token = await customerToken(SECRET, "shop-1", ID);
  assert.equal(token, await customerToken(SECRET, "shop-1", ID));
  assert.ok(isCustomerToken(token) && token.length < 50, token);
  assert.equal(parseCustomerToken(token).customerId, ID);
  assert.equal((await findCustomerByToken(database(null), SECRET, token)).customer_id, ID);
});

test("ids that are not UUIDs also work", async () => {
  const token = await customerToken(SECRET, "shop-1", "KH cũ/01");
  assert.match(token, /^k\.r[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
  assert.equal((await findCustomerByToken(database(null), SECRET, token)).customer_id, "KH cũ/01");
});

test("regenerating the link invalidates the old one", async () => {
  const old = await customerToken(SECRET, "shop-1", ID);
  assert.equal(await findCustomerByToken(database("1"), SECRET, old), null);
  const fresh = await customerToken(SECRET, "shop-1", ID, "1");
  assert.notEqual(fresh, old);
  assert.ok(await findCustomerByToken(database("1"), SECRET, fresh));
});

test("forged, altered and cross-shop tokens are rejected", async () => {
  const token = await customerToken(SECRET, "shop-1", ID);
  const other = await customerToken(SECRET, "shop-1", "11111111-1111-1111-1111-111111111111");
  const swapped = `${other.slice(0, other.lastIndexOf("."))}.${token.split(".")[2]}`;   // id khách khác + chữ ký này
  for (const bad of [
    `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`, swapped,
    await customerToken("wrong-secret", "shop-1", ID), await customerToken(SECRET, "shop-2", ID),
  ]) assert.equal(await findCustomerByToken(database(null), SECRET, bad), null, bad);
  for (const junk of ["", "k.", "k.u.abc", "abcdefgh12", `${token}.x`, "k.u!!!!.aaaaaaaaaaaaaaaaaaaaaa"]) assert.equal(parseCustomerToken(junk), null, junk);
});
