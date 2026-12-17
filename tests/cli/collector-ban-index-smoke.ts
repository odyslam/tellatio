import assert from "node:assert/strict";
import {Api,TelegramClient} from "telegram";
import {runTelegram,folderTitle,loadDialogFilters,loadCliBanList,matchBannedEntity} from "../../src/cli/runtime";
async function main(){
 const peer=(id:number)=>new Api.InputPeerUser({userId:BigInt(id) as any,accessHash:BigInt(1) as any});
 const folder=new Api.DialogFilter({id:2,title:folderTitle("Banned"),includePeers:Array.from({length:324},(_,i)=>peer(i+1)),pinnedPeers:[peer(999)],excludePeers:[]});
 folder.includePeers.push(new Api.InputPeerChat({chatId:BigInt(5001) as any}),new Api.InputPeerChannel({channelId:BigInt(5002) as any,accessHash:BigInt(1) as any}));
 let resolutions=0,filters=0;
 TelegramClient.prototype.connect=async()=>true;TelegramClient.prototype.disconnect=async()=>{};
 TelegramClient.prototype.getEntity=async()=>{resolutions++;throw Error("Collector ban index needs no resolution");};
 TelegramClient.prototype.invoke=async(req:any):Promise<any>=>{assert(req instanceof Api.messages.GetDialogFilters);filters++;return {filters:[folder]};};
 const session=Buffer.alloc(263,1);session[0]=2;session.set([149,154,167,51],1);session.writeUInt16BE(443,5);
 Object.assign(process.env,{TELEGRAM_API_ID:"1",TELEGRAM_API_HASH:"synthetic",TELEGRAM_SESSION:"1"+session.toString("base64"),TELLATIO_BAN_FOLDER_NAME:"Banned",TELLATIO_BANNED_USERS:"@blocked_fixture"});
 await runTelegram(async()=>{await loadDialogFilters();await loadDialogFilters();assert(matchBannedEntity(loadCliBanList(),new Api.User({id:BigInt(324) as any})));assert(matchBannedEntity(loadCliBanList(),new Api.User({id:BigInt(999) as any})));assert(matchBannedEntity(loadCliBanList(),new Api.User({id:BigInt(9999) as any,username:"blocked_fixture"})));},{indexedReads:true});
 assert.equal(filters,1);assert.equal(resolutions,0);
 assert(matchBannedEntity(loadCliBanList(),new Api.Chat({id:BigInt(5001) as any,title:"Fixture",photo:new Api.ChatPhotoEmpty(),participantsCount:1,date:1,version:1})));
 assert(matchBannedEntity(loadCliBanList(),new Api.Channel({id:BigInt(5002) as any,title:"Fixture",photo:new Api.ChatPhotoEmpty(),date:1})));
 // A new command must reload folders; never reuse this as cross-run evidence.
 folder.includePeers=[];folder.pinnedPeers=[];
 await runTelegram(async()=>assert(!matchBannedEntity(loadCliBanList(),new Api.User({id:BigInt(324) as any}))),{indexedReads:true});assert.equal(filters,2);
 // Hidden built-in sources cannot be covered by a static ban index.
 folder.contacts=true;await assert.rejects(runTelegram(async()=>assert.fail("No unfiltered operation"),{indexedReads:true}),/Dynamic ban/);
 console.log("indexed ban checks passed: 327 user/chat/channel folder peers, zero entity calls, one filter read per command; pins/env/dynamic guards preserved");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
