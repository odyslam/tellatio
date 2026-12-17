import assert from "node:assert/strict";
import { collectReadOnly, type Ports, type Chat } from "../../src/cli/collector";
const at=new Date().toISOString();
const last={id:1,dateISO:at,out:false,senderId:"42",verifiedReal:true};
const dm:Chat={peer:"user:42",id:"42",isUser:true,folders:["Work"],lastMessage:last};
const group:Chat={...dm,peer:"chat:7",id:"7",isUser:false};
function ports(chats=[dm]):Ports{return {inventory:async()=>({chats,folders:[],failures:[]}),tail:async()=>[last],members:async()=>({items:[],complete:true}),memberDialogs:async()=>new Map()};}
async function main(){
 const clean=await collectReadOnly(ports());assert.equal(clean.status,"complete");assert.equal(clean.proof.operations,1);assert(!JSON.stringify(clean).includes('PRIVATE_BODY'));
 const missing=ports();missing.inventory=async()=>({chats:[],folders:[],failures:['metadata-unknown:user:9']});assert.equal((await collectReadOnly(missing)).status,'partial');
 const service=ports([{...dm,lastMessage:{...last,verifiedReal:false}}]);service.tail=async()=>[{...last,verifiedReal:false}];assert.equal((await collectReadOnly(service)).status,'partial');
 const capped=ports([group]);capped.members=async()=>({items:[],complete:false});assert.equal((await collectReadOnly(capped)).status,'partial');
 const groupCap=await collectReadOnly(ports([group,{...group,peer:'chat:8'}]),{maxGroups:1});assert.equal(groupCap.status,'partial');
 const unknown=ports([group]);unknown.members=async()=>({items:[{peer:'user:99',id:'99',excluded:false}],complete:true});unknown.tail=async()=>[];assert.equal((await collectReadOnly(unknown)).status,'partial');
 let dmReads=0;const shared=ports([group,{...group,peer:'chat:8',id:'8'}]);shared.members=async()=>({items:[{peer:'user:42',id:'42',excluded:false}],complete:true});shared.memberDialogs=async()=>{dmReads++;return new Map([['user:42',last]]);};assert.equal((await collectReadOnly(shared)).status,'complete');assert.equal(dmReads,1);
 const slow=ports([group]);let further=0;slow.inventory=async()=>new Promise(resolve=>setTimeout(()=>resolve({chats:[group],folders:[],failures:[]}),20));slow.members=async()=>{further++;return {items:[],complete:true};};const timed=await collectReadOnly(slow,{rpcTimeoutMs:1});assert.equal(timed.status,'partial');assert.equal(further,0);
 await assert.rejects(collectReadOnly(ports(),{timeoutMs:999999}));
 // Actual command lifecycle, with all Telegram methods replaced. No native login.
 const {Api,TelegramClient}=require('telegram');const R=require('../../src/cli/runtime'),K=require('../../src/cli/commands');
 let connects=0,disconnects=0,resolves=0,dialogs=0,requests=0;
 const user=new Api.User({id:BigInt(42),accessHash:BigInt(999),firstName:'Fixture'}),peer=new Api.InputPeerUser({userId:BigInt(42),accessHash:BigInt(999)});
 const folder=(id:number,name:string,includePeers:any[]=[])=>new Api.DialogFilter({id,title:R.folderTitle(name),includePeers,pinnedPeers:[],excludePeers:[]});
 const privatePeer=new Api.InputPeerUser({userId:BigInt(99),accessHash:BigInt(888)});
 const filters=[folder(2,'Work',[peer,privatePeer]),folder(3,'FRENS',[privatePeer]),folder(4,'Life')];
 TelegramClient.prototype.connect=async()=>{connects++;return true;};TelegramClient.prototype.disconnect=async()=>{disconnects++;};
 TelegramClient.prototype.getEntity=async()=>{resolves++;throw Error('No resolution expected');};TelegramClient.prototype.getDialogs=async()=>{dialogs++;throw Error('No recent dialog scan expected');};
 TelegramClient.prototype.invoke=async(req:any)=>{requests++;if(req instanceof Api.messages.GetDialogFilters)return {filters};if(req instanceof Api.messages.GetPeerDialogs){assert.deepEqual(req.peers.map((p:any)=>String(p.peer.userId)),['42']);const message=new Api.Message({id:1,peerId:new Api.PeerUser({userId:BigInt(42)}),date:Math.floor(Date.now()/1000),message:'PRIVATE_BODY',out:false,fromId:new Api.PeerUser({userId:BigInt(42)})});return {users:[user],chats:[],messages:[message],dialogs:[new Api.Dialog({peer:new Api.PeerUser({userId:BigInt(42)}),topMessage:1,readInboxMaxId:0,readOutboxMaxId:0,unreadCount:1,unreadMentionsCount:0,unreadReactionsCount:0,notifySettings:new Api.PeerNotifySettings({})})]};}throw Error('Unexpected request');};
 process.env.TELEGRAM_API_ID='1';process.env.TELEGRAM_API_HASH='synthetic';process.env.TELEGRAM_SESSION='';process.env.TELLATIO_BAN_FOLDER_NAME='Banned';
 // StringSession accepts empty synthetic session but requireEnv needs a truthy value;
 // runLocal avoids authentication while the lifecycle itself is tested below with
 // a stubbed connection constructor/session path by using a valid empty session encoding.
 const encoded=Buffer.alloc(263,1);encoded[0]=2;encoded.set([149,154,167,51],1);encoded.writeUInt16BE(443,5);process.env.TELEGRAM_SESSION='1'+encoded.toString('base64');
 const result:any=await R.runTelegram(()=>K.cmdCollect({folders:'Work,Optional','optional-folders':'Optional','exclude-folders':'FRENS,Life'}));
 assert.equal(connects,1);assert.equal(disconnects,1);assert.equal(resolves,0);assert.equal(dialogs,0);assert.equal(result.status,'complete');assert.equal(result.chats.length,1);assert(!JSON.stringify(result).includes('PRIVATE_BODY'));assert(requests<=4);
 await assert.rejects(R.runTelegram(()=>K.cmdCollect({folders:'Work','exclude-folders':''})),/exclusion/);
 assert.equal((await R.runTelegram(()=>K.cmdCollect({folders:'Work','exclude-folders':'Missing'})) as any).status,'partial');
 // Exercise the real group/member adapter, including privacy exclusions and
 // exact dialog.topMessage matching (not an arbitrary message from the batch).
 const groupEntity=new Api.Chat({id:BigInt(7),title:'Fixture group',photo:new Api.ChatPhotoEmpty({}),participantsCount:2,date:1,version:1});
 const groupPeer=new Api.InputPeerChat({chatId:BigInt(7)});
 filters[0].includePeers.push(groupPeer);
 const privateUser=new Api.User({id:BigInt(99),firstName:'Private'});let missingTop=false,tailReads=0;
 TelegramClient.prototype.getParticipants=async()=>Object.assign([user,privateUser],{total:2});
 TelegramClient.prototype.getMessages=async()=>{tailReads++;return [];};
 TelegramClient.prototype.invoke=async(req:any)=>{
   if(req instanceof Api.messages.GetDialogFilters)return {filters};
   assert(req instanceof Api.messages.GetPeerDialogs);assert(!req.peers.some((p:any)=>String(p.peer.userId)==='99'));
   const groupBatch=req.peers.some((p:any)=>p.peer instanceof Api.InputPeerChat);
   const peerUser=new Api.PeerUser({userId:BigInt(42)}),peerChat=new Api.PeerChat({chatId:BigInt(7)});
   const makeDialog=(peer:any,topMessage:number)=>new Api.Dialog({peer,topMessage,readInboxMaxId:0,readOutboxMaxId:0,unreadCount:1,unreadMentionsCount:0,unreadReactionsCount:0,notifySettings:new Api.PeerNotifySettings({})});
   const makeMessage=(peerId:any,id:number)=>new Api.Message({id,peerId,date:Math.floor(Date.now()/1000),message:'PRIVATE_BODY',out:false,fromId:peerUser});
   return {users:[user],chats:groupBatch?[groupEntity]:[],messages:[makeMessage(peerUser,1),...(groupBatch?[makeMessage(peerChat,2)]:[])],
     dialogs:[makeDialog(peerUser,!groupBatch&&missingTop?999:1),...(groupBatch?[makeDialog(peerChat,2)]:[])]};
 };
 const flags={folders:'Work','exclude-folders':'FRENS,Life'};
 const withGroup:any=await R.runTelegram(()=>K.cmdCollect(flags));assert.equal(withGroup.status,'complete',JSON.stringify(withGroup.failures));
 const collectedGroup=withGroup.chats.find((c:any)=>c.peer==='chat:7');assert.equal(collectedGroup.membersComplete,true);assert.equal(collectedGroup.memberDMs.length,1);assert.equal(tailReads,0);
 missingTop=true;const unknownTop:any=await R.runTelegram(()=>K.cmdCollect(flags));assert.equal(unknownTop.status,'partial');assert.equal(tailReads,1);
 assert.equal(resolves,0);assert.equal(dialogs,0);assert(!JSON.stringify(withGroup).includes('PRIVATE_BODY'));
 console.log('collector offline checks passed: one lifecycle, exact peers, no dialog rescans/body output, partial/capped/timeout guards');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
