import assert from "node:assert/strict";
import { Api, TelegramClient } from "telegram";
import { runTelegram, folderTitle } from "../../src/cli/runtime";
import { cmdCollect } from "../../src/cli/commands";
async function main(){
 const input=(id:number)=>new Api.InputPeerUser({userId:BigInt(id) as any,accessHash:BigInt(1) as any});
 const folder=(id:number,name:string,includePeers:any[]=[])=>new Api.DialogFilter({id,title:folderTitle(name),includePeers,pinnedPeers:[],excludePeers:[]});
 const filters=[folder(2,"Work",Array.from({length:201},(_,i)=>input(i+1))),folder(3,"FRENS"),folder(4,"Life")];
 let peerReads=0,disconnects=0;
 TelegramClient.prototype.connect=async()=>true;
 TelegramClient.prototype.disconnect=async()=>{disconnects++;};
 TelegramClient.prototype.getEntity=async()=>{throw Error("No entity resolution");};
 TelegramClient.prototype.getDialogs=async()=>{throw Error("No recent-dialog lookup");};
 TelegramClient.prototype.invoke=async(req:any):Promise<any>=>{
  if(req instanceof Api.messages.GetDialogFilters)return {filters};
  assert(req instanceof Api.messages.GetPeerDialogs);peerReads++;
  await new Promise(r=>setTimeout(r,40));
  return {users:[],chats:[],messages:[],dialogs:[]};
 };
 const session=Buffer.alloc(263,1);session[0]=2;session.set([149,154,167,51],1);session.writeUInt16BE(443,5);
 Object.assign(process.env,{TELEGRAM_API_ID:"1",TELEGRAM_API_HASH:"synthetic",TELEGRAM_SESSION:"1"+session.toString("base64"),TELLATIO_BAN_FOLDER_NAME:"Banned"});
 const result:any=await runTelegram(()=>cmdCollect({folders:"Work","exclude-folders":"FRENS,Life","rpc-timeout-ms":"5"}));
 assert.equal(result.status,"partial");assert(result.failures.includes("rpc-timeout"));assert.equal(disconnects,1);
 await new Promise(r=>setTimeout(r,100));
 assert.equal(peerReads,1,"a timed-out provider batch must not schedule subsequent batches");
 console.log("collector deadline checks passed: one in-flight batch, no later batches after timeout/disconnect");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
