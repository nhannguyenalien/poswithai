import test from "node:test";
import assert from "node:assert/strict";
import {restoreGold} from "../functions/_modules/gold/legacy.js";

const profile = {id:"1234",email:"test@example.com",verified_email:true};
const data = {tenant:"gold-test",types:[{id:"one",name:"Gold"}],config:{
  theme:"ruby",shop:"Test",items:[],templates:[],phone:"",address:"",message:"",accent:"#ffd575"
},months:{},prices:{}};
const env = {GOLD_HISTORY:{get:async key=>{
  assert.equal(key,"migration/v1/google/03ac674216f3e15c761ee1a5e255f067.json");
  return {json:async()=>data};
}}};
test("Only new verified identities can provision a separate legacy store",async()=>{
  const users=[], sql = ([query])=>query;
  sql.transaction=async queries=>assert.match(queries.at(-1),/INSERT INTO gold_boards/);
  assert.equal(await restoreGold(sql,env,{...profile,verified_email:false},users),false);
  assert.equal(await restoreGold(sql,env,profile,users),true);
  assert.equal(users[0].tenant_id,data.tenant);
  assert.equal(await restoreGold(sql,env,profile,users),false);
  assert.equal(await restoreGold(sql,env,profile,[{status:"active",tenant_id:"other"}]),false);
});
test("A failed transaction cannot start a session", async()=>{
  const users=[],sql=()=>null;
  sql.transaction=async()=>{throw Error("fail")};
  await assert.rejects(restoreGold(sql,env,profile,users),/fail/);
  assert.equal(users.length,0);
});
