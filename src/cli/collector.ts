// One read-only collection lifecycle. All provider work stays behind these ports.
// A timed-out RPC is not cancellable: abort the whole collection, never start
// another RPC while it could still be running. runTelegram disconnects in finally.
export type Last = { id: number; dateISO: string | null; out: boolean; senderId?: string; senderUsername?: string; verifiedReal?: boolean };
export type Chat = { peer: string; id: string; name?: string; username?: string; isUser: boolean; folders: string[]; lastMessage: Last | null };
export type Member = { peer: string; id: string; username?: string; excluded: boolean };
export type Inventory = { chats: Chat[]; failures: string[]; folders: Record<string, unknown>[] };
export type Ports = {
  inventory: (signal: AbortSignal) => Promise<Inventory>;
  tail: (peer: string, limit: number, signal: AbortSignal) => Promise<Last[]>;
  members: (peer: string, limit: number, signal: AbortSignal) => Promise<{items: Member[]; complete: boolean}>;
  memberDialogs: (members: Member[], signal: AbortSignal) => Promise<Map<string, Last | null>>;
};
export type Limits = { maxChats: number; maxGroups: number; maxMemberDms: number; messageLimit: number; memberLimit: number; rpcTimeoutMs: number; timeoutMs: number };
export const defaults: Limits = { maxChats:500,maxGroups:500,maxMemberDms:3000,messageLimit:12,memberLimit:100,rpcTimeoutMs:20000,timeoutMs:240000 };
class Stop extends Error {}
export async function collectReadOnly(ports: Ports, overrides: Partial<Limits> = {}, clock=Date.now) {
  const limits = {...defaults,...overrides};
  for (const k of Object.keys(defaults) as (keyof Limits)[]) {
    if (!Number.isInteger(limits[k]) || limits[k]<1 || limits[k]>defaults[k]) throw new Error("Invalid collector budget");
  }
  const started=clock(), failures:string[]=[], rows:any[]=[], dmCache=new Map<string,Last|null>();
  let calls=0, groups=0, memberDms=0;
  const groupMembers=new Map<any,Member[]>();
  const controller=new AbortController();
  function stop(reason:string):Stop {const error=new Stop(reason);controller.abort(error);return error;}
  async function read<T>(fn:(signal:AbortSignal)=>Promise<T>):Promise<T> {
    controller.signal.throwIfAborted();
    const remaining=Math.min(limits.rpcTimeoutMs,limits.timeoutMs-(clock()-started));
    if(remaining<=0)throw stop("collection-deadline");
    calls++;let timer:ReturnType<typeof setTimeout>|undefined;
    try {return await Promise.race([fn(controller.signal),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(stop("rpc-timeout")),remaining);})]);}
    finally {if(timer)clearTimeout(timer);}
  }
  function valid(m:Last|null|undefined):m is Last {return !!m&&m.verifiedReal===true&&Number.isSafeInteger(m.id)&&m.id>0&&typeof m.dateISO==='string'&&Number.isFinite(Date.parse(m.dateISO))&&typeof m.out==='boolean';}
  async function last(peer:string,metadata:Last|null):Promise<Last|null> {
    if(valid(metadata))return metadata;
    const messages=await read(signal=>ports.tail(peer,limits.messageLimit,signal));
    // Service-only/capped/empty history is unknown, never inferred inactive.
    const real=messages.filter(valid).sort((a,b)=>Date.parse(b.dateISO!)-Date.parse(a.dateISO!)||b.id-a.id);
    if(!real.length)failures.push(`tail-unknown:${peer}`);
    return real[0]||null;
  }
  let folders:Record<string,unknown>[]=[];
  try {
    const inventory=await read(ports.inventory);folders=inventory.folders;failures.push(...inventory.failures);
    if(inventory.chats.length>limits.maxChats)failures.push("chat-cap");
    for(const chat of inventory.chats.slice(0,limits.maxChats)) {
      const row={...chat,lastMessage:null as Last|null,memberDMs:[] as {peer:string;lastMessage:Last|null}[],membersComplete:chat.isUser};rows.push(row);
      try {
        row.lastMessage=await last(chat.peer,chat.lastMessage);
        if(chat.isUser)continue;
        if(groups++>=limits.maxGroups){failures.push(`group-cap:${chat.peer}`);continue;}
        const members=await read(signal=>ports.members(chat.peer,limits.memberLimit,signal));
        row.membersComplete=members.complete;
        if(!members.complete){failures.push(`members-incomplete:${chat.peer}`);continue;}
        groupMembers.set(row,members.items.filter(m=>!m.excluded));
      } catch(e) {
        if(e instanceof Stop || /AUTH_KEY_DUPLICATED|SESSION_REVOKED/.test(e instanceof Error?e.message:""))throw e;
        failures.push(`peer-read-failed:${chat.peer}`); // No provider body in receipts.
      }
    }
    // Read unique group members in bounded batches, not once per small group.
    // Keep an explicit DM read: folder metadata alone must not waive the
    // independent group-member DM coverage check.
    const wanted=new Map<string,Member>();
    for(const members of groupMembers.values())for(const member of members)if(!dmCache.has(member.peer))wanted.set(member.peer,member);
    const pending=[...wanted.values()];
    if(pending.length>limits.maxMemberDms)failures.push("member-dm-cap");
    for(let i=0;i<Math.min(pending.length,limits.maxMemberDms);i+=100){
      const batch=pending.slice(i,Math.min(i+100,limits.maxMemberDms));memberDms+=batch.length;
      try{
        const dialogs=await read(signal=>ports.memberDialogs(batch,signal));
        for(const member of batch)dmCache.set(member.peer,await last(member.peer,dialogs.get(member.peer)||null));
      }catch(e){
        if(e instanceof Stop||/AUTH_KEY_DUPLICATED|SESSION_REVOKED/.test(e instanceof Error?e.message:""))throw e;
        failures.push("member-batch-failed");
      }
    }
    // Reconcile duplicate direct rows with the later verified DM observation.
    // Conflicting same-time evidence still reaches the consumer and fails closed.
    for(const row of rows)if(row.isUser){const m=dmCache.get(row.peer);if(valid(m)&&valid(row.lastMessage)&&
      Date.parse(m.dateISO!)>=Date.parse(row.lastMessage.dateISO!)&&m.id>=row.lastMessage.id&&
      (Date.parse(m.dateISO!)>Date.parse(row.lastMessage.dateISO!)||m.id>row.lastMessage.id))row.lastMessage=m;}
    for(const [row,members] of groupMembers){
      for(const member of members){const newest=dmCache.get(member.peer)||null;row.memberDMs.push({peer:member.peer,lastMessage:newest});if(!newest)row.membersComplete=false;}
      if(!row.membersComplete)failures.push(`member-dm-unknown:${row.peer}`);
    }
  } catch(e) {failures.push(e instanceof Stop?e.message:"collection-failed");}
  return {schemaVersion:1,kind:"telegram-collection",status:failures.length?"partial":"complete",startedAt:new Date(started).toISOString(),observedAt:new Date(clock()).toISOString(),
    proof:{complete:failures.length===0,chats:rows.length,groups,memberDms,operations:calls},folders,chats:rows,failures};
}
