import assert from "node:assert/strict";
import {Api,TelegramClient} from "telegram";
import {runTelegram,folderTitle} from "../../src/cli/runtime";
import {cmdCollect} from "../../src/cli/commands";
async function main(){
 const id=BigInt(7) as any,userId=BigInt(42) as any;
 const user=new Api.User({id:userId,accessHash:BigInt(1) as any,firstName:"Fixture"});
 const group=new Api.Chat({id,title:"Fixture group",photo:new Api.ChatPhotoEmpty(),participantsCount:2,date:1,version:1});
 const folder=(n:number,title:string,includePeers:Api.TypeInputPeer[]=[])=>new Api.DialogFilter({id:n,title:folderTitle(title),includePeers,pinnedPeers:[],excludePeers:[]});
 const filters=[folder(2,"Work",[new Api.InputPeerChat({chatId:id})]),folder(3,"FRENS"),folder(4,"Life")];
 const peer=new Api.PeerChat({chatId:id});let memberReads=0;
 TelegramClient.prototype.connect=async()=>true;TelegramClient.prototype.disconnect=async()=>{};
 TelegramClient.prototype.invoke=async(req:any):Promise<any>=>{
  if(req instanceof Api.messages.GetDialogFilters)return {filters};
  if(req instanceof Api.messages.GetFullChat){memberReads++;return {fullChat:new Api.ChatFull({id,about:"",participants:new Api.ChatParticipantsForbidden({chatId:id}),chatPhoto:new Api.PhotoEmpty({id:BigInt(0) as any}),notifySettings:new Api.PeerNotifySettings({}),botInfo:[]}),users:[user],chats:[group]};}
  assert(req instanceof Api.messages.GetPeerDialogs);
  return {users:[user],chats:[group],messages:[new Api.Message({id:1,peerId:peer,date:Math.floor(Date.now()/1000)-1,message:"PRIVATE_BODY",out:true,fromId:new Api.PeerUser({userId})})],dialogs:[new Api.Dialog({peer,topMessage:1,readInboxMaxId:0,readOutboxMaxId:0,unreadCount:0,unreadMentionsCount:0,unreadReactionsCount:0,notifySettings:new Api.PeerNotifySettings({})})]};
 };
 const session=Buffer.alloc(263,1);session[0]=2;session.set([149,154,167,51],1);session.writeUInt16BE(443,5);
 Object.assign(process.env,{TELEGRAM_API_ID:"1",TELEGRAM_API_HASH:"synthetic",TELEGRAM_SESSION:"1"+session.toString("base64"),TELLATIO_BAN_FOLDER_NAME:"Banned"});
 // Exercise the installed SDK getParticipants behavior, not a normalized port:
 // ChatParticipantsForbidden becomes [] with total=0.
 const result:any=await runTelegram(()=>cmdCollect({folders:"Work","exclude-folders":"FRENS,Life"}),{indexedReads:true});
 assert.equal(memberReads,1);assert.equal(result.status,"partial");assert(result.failures.includes("members-incomplete:chat:7"),JSON.stringify(result.failures));
 assert.equal(result.chats[0].membersComplete,false);assert(!JSON.stringify(result).includes("PRIVATE_BODY"));
 console.log("hidden member checks passed: actual SDK forbidden-list response is partial, never complete zero-member coverage");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
