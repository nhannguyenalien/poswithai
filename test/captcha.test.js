import test from "node:test";
import assert from "node:assert/strict";
import { createChallenge, checkAnswer, createPass, checkPass, tokenInfo } from "../functions/_captcha.js";

const SECRET = "test-secret", SLUG = "abcdefgh1234";
const solve = async challenge => {
  const hits = [];
  for (const o of challenge.options) if (await checkAnswer(SECRET, SLUG, challenge.token, o.id)) hits.push(o.id);
  return hits;
};

test("a challenge has six different pictures and exactly one correct answer", async () => {
  for (let i = 0; i < 30; i++) {
    const c = await createChallenge(SECRET, SLUG);
    assert.equal(c.options.length, 6);
    assert.equal(new Set(c.options.map(o => o.emoji)).size, 6);
    assert.ok(c.question);
    assert.equal((await solve(c)).length, 1);
    assert.deepEqual(Object.keys(c.options[0]).sort(), ["emoji", "id"]);   // không lộ tên hình theo lựa chọn
  }
});

test("answers and passes are bound to the shop, the secret and an expiry", async () => {
  const c = await createChallenge(SECRET, SLUG);
  const [right] = await solve(c);
  assert.equal(await checkAnswer(SECRET, "othershop999", c.token, right), false);
  assert.equal(await checkAnswer("wrong", SLUG, c.token, right), false);
  const [nonce, , mac] = c.token.split(".");
  assert.equal(await checkAnswer(SECRET, SLUG, `${nonce}.1000000000.${mac}`, right), false);
  assert.equal(tokenInfo(`${nonce}.1000000000.${mac}`), null);
  assert.equal(tokenInfo("rác"), null);
  const pass = await createPass(SECRET, SLUG);
  assert.equal(await checkPass(SECRET, SLUG, pass), true);
  assert.equal(await checkPass(SECRET, "othershop999", pass), false);
  assert.equal(await checkPass(SECRET, SLUG, c.token), false);           // câu hỏi không dùng làm vé được
  assert.ok(tokenInfo(pass).nonce);
});
