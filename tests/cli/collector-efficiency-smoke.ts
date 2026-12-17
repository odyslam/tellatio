import assert from "node:assert/strict";
import {collectReadOnly,type Chat,type Ports} from "../../src/cli/collector";
const last={id:1,dateISO:"2026-12-16T17:00:00Z",out:false,senderId:"42",verifiedReal:true};
const dm:Chat={peer:"user:42",id:"42",isUser:true,folders:["Work"],lastMessage:last};
const groups=Array.from({length:24},(_,i)=>({...dm,peer:`chat:${1000+i}`,id:String(1000+i),isUser:false}));
async function main(){
 let batches=0,readPeers:string[]=[];
 const ports:Ports={inventory:async()=>({chats:[...groups,dm],folders:[],failures:[]}),tail:async()=>{throw Error("Real metadata must avoid tails");},
  members:async peer=>({complete:true,items:[{peer:"user:42",id:"42",excluded:false},{peer:`user:${Number(peer.split(":")[1])+10000}`,id:String(Number(peer.split(":")[1])+10000),excluded:false}]}),
  memberDialogs:async members=>{batches++;readPeers.push(...members.map(m=>m.peer));return new Map(members.map(m=>[m.peer,last]));}};
 const r=await collectReadOnly(ports);assert.equal(r.status,"complete");assert.equal(batches,1);assert.equal(readPeers.length,25);assert(readPeers.includes("user:42"));
 for(const row of r.chats.filter(c=>!c.isUser)){assert.equal(row.membersComplete,true);assert.equal(row.memberDMs.length,2);}
 assert.equal(r.proof.memberDms,25);assert.equal(r.proof.operations,26);
 const capped=await collectReadOnly(ports,{maxMemberDms:1});assert.equal(capped.status,"partial");assert(capped.failures.includes("member-dm-cap"));
 assert(capped.chats.some(c=>!c.isUser&&!c.membersComplete));
 const service:Ports={...ports,inventory:async()=>({chats:[dm,groups[0]],folders:[],failures:[]}),members:async()=>({complete:true,items:[{peer:"user:42",id:"42",excluded:false}]}),memberDialogs:async()=>new Map([["user:42",last]])};
 assert.equal((await collectReadOnly(service)).status,"complete");
 const newer={...last,id:2,dateISO:"2026-12-16T17:01:00Z",out:true};
 service.memberDialogs=async()=>new Map([["user:42",newer]]);
 const advanced=await collectReadOnly(service);assert.equal(advanced.chats.find(c=>c.isUser)?.lastMessage?.id,2);
 service.memberDialogs=async()=>new Map([["user:42",{...last,id:99,dateISO:"2026-12-16T16:00:00Z"}]]);
 const contradictory=await collectReadOnly(service);assert.equal(contradictory.chats.find(c=>c.isUser)?.lastMessage?.id,1);

 console.log("collector efficiency checks passed: 24 group DM lookups -> one batch; shared members deduplicated; caps remain partial");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
