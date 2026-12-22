import assert from "node:assert/strict";
import { Api, TelegramClient } from "telegram";
import { historyPage, historyRequest } from "../../src/cli/history-page";

const peer = new Api.InputPeerChannel({ channelId: BigInt(42) as any, accessHash: BigInt(0) as any });
const message = (id: number, date = 172800) => new Api.Message({ id, date, peerId: new Api.PeerChannel({ channelId: BigInt(42) as any }), message: "Synthetic source text" });
const response = (messages: Api.TypeMessage[]) => new Api.messages.Messages({ messages, chats: [], users: [] });
const request = historyRequest(peer, 2, 0);
assert.equal(request.hash.toString(), "0");
for (const field of ["offsetDate","addOffset","maxId","minId"] as const) assert.equal(request[field], 0);
const serialize = (m: Api.Message | Api.MessageService) => ({ id: m.id, date: m.date, out: m.out === true, text: m.message });
const page = (rows: Api.TypeMessage[], allowed = (_: Api.Message | Api.MessageService) => true) => historyPage(request, response(rows), allowed, serialize);
assert.deepEqual(page([message(9)]).coverage, {format:1,method:"messages.getHistory",peer:"-10042",offset_id:0,limit:2,raw_count:1,filtered_count:0,unavailable_count:0,exhausted:false});
assert.equal(page([]).coverage.exhausted, true);
const filtered = page([message(9)], () => false);
assert.equal(filtered.coverage.filtered_count, 1);
assert.equal(filtered.coverage.exhausted, false);
assert.deepEqual(filtered.messages, []);
assert.equal(page([new Api.MessageEmpty({id:9})]).coverage.unavailable_count, 1);
for (const rows of [[message(9),message(9)], [message(8),message(9)], [message(9,172800),message(8,172801)], [message(9,0)], [message(9),message(8),message(7)]]) assert.throws(() => page(rows));
const zero = message(9); zero.id = 0; assert.throws(()=>page([zero]));
const wrong = message(9); wrong.peerId = new Api.PeerUser({userId:BigInt(42) as any}); assert.throws(()=>page([wrong]));
assert.throws(()=>historyPage(historyRequest(peer,2,9),response([message(9)]),()=>true,serialize));
assert.throws(()=>historyPage(request,new Api.messages.MessagesNotModified({count:0}),()=>true,serialize));
assert.throws(()=>historyPage(request,new Api.messages.MessagesSlice({count:1,inexact:true,messages:[message(9)],users:[],chats:[]}),()=>true,serialize));
for (const limit of [0,-1,101,1.5,NaN]) assert.throws(()=>historyRequest(peer,limit,0));
for (const offset of [-1,1.5,2147483648,NaN]) assert.throws(()=>historyRequest(peer,1,offset));

async function main() {
  const runtime = await import("../../src/cli/runtime");
  const { cmdMsgRead } = await import("../../src/cli/commands");
  const calls: string[] = [];
  let folderFixture=false, mediaFixture=false;
  TelegramClient.prototype.connect = async () => true;
  TelegramClient.prototype.disconnect = async () => {};
  TelegramClient.prototype.getEntity = (async () => new Api.Channel({id:BigInt(42) as any,title:"Synthetic",photo:new Api.ChatPhotoEmpty(),date:1,megagroup:true})) as unknown as typeof TelegramClient.prototype.getEntity;
  TelegramClient.prototype.getInputEntity = async () => peer;
  TelegramClient.prototype.getMessages = async () => { throw new Error("coverage must not use the filtering iterator"); };
  TelegramClient.prototype.invoke = (async (rpc: any) => {
    calls.push(rpc.className);
    if (rpc instanceof Api.messages.GetDialogFilters) return new Api.messages.DialogFilters({filters:folderFixture?[new Api.DialogFilter({id:2,title:new Api.TextWithEntities({text:"-Approved",entities:[]}),pinnedPeers:[],includePeers:[peer],excludePeers:[]})]:[]});
    assert(rpc instanceof Api.messages.GetHistory);
    assert.equal(rpc.offsetId, 0); assert.equal(rpc.limit, 2);
    const m = new Api.Message({id:9,date:172800,peerId:new Api.PeerChannel({channelId:BigInt(42) as any}),fromId:new Api.PeerUser({userId:BigInt(77) as any}),message:"Synthetic source text",media:new Api.MessageMediaWebPage({webpage:new Api.WebPageEmpty({id:BigInt(88) as any})})});
    if(mediaFixture)m.media=new Api.MessageMediaDocument({document:new Api.Document({id:BigInt(88) as any,accessHash:BigInt(1) as any,fileReference:Buffer.from("private"),date:172800,mimeType:"text/plain",size:BigInt(4) as any,dcId:2,attributes:[]})});
    return new Api.messages.Messages({messages:[m],chats:[],users:[new Api.User({id:BigInt(77) as any,username:"blocked_fixture"})]});
  }) as typeof TelegramClient.prototype.invoke;
  for (const key of ["TELEGRAM_API_ID_FILE","TELEGRAM_API_HASH_FILE","TELEGRAM_SESSION_FILE"]) delete process.env[key];
  process.env.TELEGRAM_API_ID = "1"; process.env.TELEGRAM_API_HASH = "offline-fixture";
  process.env.TELEGRAM_SESSION = "1AQAJMTI3LjAuMC4xAbs=";
  process.env.TELLATIO_BANNED_USERS = "";
  process.env.TELLATIO_WRITE_GUARD = "enforce"; process.env.TELLATIO_ALLOW_WRITES = "0";
  const actual: any = await runtime.runTelegram(()=>cmdMsgRead(["-10042"],{limit:"2","offset-id":"0",coverage:"true"}));
  assert.equal(actual.coverage.peer,"-10042"); assert.equal(actual.messages[0].out,false);
  assert.equal(actual.messages[0].text,"Synthetic source text");
  assert.deepEqual(actual.messages[0].mediaEvidence,{format:1,kind:"link_empty",id:"88",url:""});
  process.env.TELLATIO_BANNED_USERS = "@blocked_fixture";
  const banned: any = await runtime.runTelegram(()=>cmdMsgRead(["-10042"],{limit:"2",coverage:"true"}));
  assert.equal(banned.coverage.filtered_count,1); assert.deepEqual(banned.messages,[]);
  process.env.TELLATIO_BANNED_USERS = "";
  const { cliForDaemon } = await import("../../src/cli/registry");
  let stdout="",exitCode=0;
  await cliForDaemon().serve(["msg","read","--limit","2","--offsetId","0","--coverage","--format","json","--peer=-10042"],{stdout:s=>{stdout+=s;},exit:code=>{exitCode=code;},env:process.env});
  assert.equal(exitCode,0,stdout);
  const served=JSON.parse(stdout);
  assert.equal(served.coverage.peer,"-10042");
  assert.deepEqual(served.messages[0].mediaEvidence,{format:1,kind:"link_empty",id:"88",url:""});
  const mediaRequest=JSON.stringify({formats:["text/plain"],file_bytes:1024,budget_bytes:1024,since:172800,until:259200});
  const mediaArgs=["msg","read","--limit","2","--offsetId","0","--coverage","--ephemeralMedia",mediaRequest,"--format","json","--peer=-10042"];
  delete process.env.TELLATIO_EPHEMERAL_MEDIA_AUTHORIZE;stdout="";exitCode=0;let before=calls.length;
  await cliForDaemon().serve(mediaArgs,{stdout:s=>{stdout+=s;},exit:c=>{exitCode=c;},env:process.env});
  assert.notEqual(exitCode,0);assert.equal(calls.length,before);
  process.env.TELLATIO_EPHEMERAL_MEDIA_AUTHORIZE="selected-day-media-in-memory-no-files";mediaFixture=true;
  TelegramClient.prototype.downloadMedia=async(_media,params:any)=>{params.outputFile.write(Buffer.from("test"));params.outputFile.close();return undefined;};
  stdout="";exitCode=0;
  await cliForDaemon().serve(mediaArgs,{stdout:s=>{stdout+=s;},exit:c=>{exitCode=c;},env:process.env});
  assert.equal(exitCode,0,stdout);assert.deepEqual(JSON.parse(stdout).messages[0].mediaEvidence,{format:1,kind:"attachment",id:"88",media_kind:"file",mime:"text/plain",bytes:4,data:"dGVzdA=="});mediaFixture=false;
  folderFixture=true;stdout="";exitCode=0;
  await cliForDaemon().serve(["chats","folder","--format","json","--folder=-Approved"],{stdout:s=>{stdout+=s;},exit:c=>{exitCode=c;},env:process.env});
  assert.equal(exitCode,0,stdout);assert.equal(JSON.parse(stdout)[0].id,"42");folderFixture=false;
  for(const args of [["msg","read"],["msg","read","other","--peer=-10042"],["msg","read","--peer="],["chats","folder"],["chats","folder","other","--folder=Approved"]]) {
    const before=calls.length;let code=0;
    await cliForDaemon().serve([...args,"--format","json"],{stdout:()=>{},exit:c=>{code=c;},env:process.env});
    assert.notEqual(code,0);assert.equal(calls.length,before);
  }
  assert(calls.every(c=>["messages.GetHistory","messages.GetDialogFilters"].includes(c)));
  for (const flags of ([{since:"yesterday"},{date:"yesterday"},{until:"today"},{"min-id":"1"}] as Record<string,string>[])) {
    const before=calls.length;
    await assert.rejects(cmdMsgRead(["-10042"],{coverage:"true",...flags})); assert.equal(calls.length,before);
  }
  console.log("History coverage: raw page, filters, gaps, ordering, peer binding, command wiring and read-only RPC checks passed");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
