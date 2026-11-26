import test from "node:test";
import assert from "node:assert/strict";
import { turnstileConfig, verifyTurnstile, TURNSTILE_ACTION } from "../functions/_turnstile.js";

const env = { TURNSTILE_SECRET_KEY: "test-secret" };
const url = "https://pos.schoolsai.work/api/public-upload/abc";
const config = turnstileConfig(env, url);
const reply = (body, ok = true) => async () => ({ ok, json: async () => body });
const good = { success: true, action: TURNSTILE_ACTION, hostname: "pos.schoolsai.work" };

test("Turnstile is off without a secret or on a hostname the widget does not cover", () => {
  assert.equal(turnstileConfig({}, url), null);
  assert.equal(turnstileConfig(env, "https://preview.pos-app.pages.dev/x"), null);
  assert.equal(turnstileConfig(env, "http://localhost:8788/x"), null);
  assert.ok(turnstileConfig(env, "https://pos.phanmemvangta.com/x"));
  assert.ok(turnstileConfig({ ...env, TURNSTILE_HOSTNAMES: "a.example" }, "https://a.example/x"));
  assert.ok(config.siteKey.startsWith("0x4AAAA"));
});

test("only a successful reply with the expected action and hostname passes", async () => {
  let sent;
  assert.equal(await verifyTurnstile(config, "tok", "1.2.3.4", async (u, o) => { sent = { u, body: o.body }; return { ok: true, json: async () => good }; }), true);
  assert.match(sent.u, /siteverify$/);
  assert.equal(sent.body.get("secret"), "test-secret");
  assert.equal(sent.body.get("response"), "tok");
  assert.equal(sent.body.get("remoteip"), "1.2.3.4");
  for (const bad of [{ ...good, success: false }, { ...good, action: "login" }, { ...good, hostname: "evil.example" }]) {
    assert.equal(await verifyTurnstile(config, "tok", null, reply(bad)), false);
  }
});

test("it fails closed on missing tokens, HTTP errors and network errors", async () => {
  const never = async () => { throw new Error("should not be called"); };
  assert.equal(await verifyTurnstile(config, "", null, never), false);
  assert.equal(await verifyTurnstile(config, "x".repeat(2049), null, never), false);
  assert.equal(await verifyTurnstile(config, null, null, never), false);
  assert.equal(await verifyTurnstile(config, "tok", null, reply(good, false)), false);
  assert.equal(await verifyTurnstile(config, "tok", null, async () => { throw new Error("offline"); }), false);
});
