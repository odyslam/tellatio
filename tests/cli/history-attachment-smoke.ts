import assert from "node:assert/strict";
import { Api } from "telegram";
import { historyAttachments, mediaRequest, MediaRequest } from "../../src/cli/history-attachment";
const long=(n:number)=>BigInt(n) as any;
const request: MediaRequest={formats:["image/jpeg","image/png","audio/ogg","application/pdf","text/plain"],file_bytes:4096,budget_bytes:8192,since:172800,until:259200};
const document=(mime:string,voice=false)=>new Api.MessageMediaDocument({document:new Api.Document({id:long(88),accessHash:long(1),fileReference:Buffer.from("PRIVATE_REFERENCE"),date:172800,mimeType:mime,size:long(4),dcId:2,attributes:voice?[new Api.DocumentAttributeAudio({voice:true,duration:1})]:[new Api.DocumentAttributeFilename({fileName:"PRIVATE_FILENAME"})]})});
const photo=()=>new Api.MessageMediaPhoto({photo:new Api.Photo({id:long(88),accessHash:long(1),fileReference:Buffer.from("PRIVATE_REFERENCE"),date:172800,dcId:2,sizes:[new Api.PhotoSize({type:"s",w:1,h:1,size:8}),new Api.PhotoSizeProgressive({type:"y",w:2,h:2,sizes:[2,4]})]})});
async function main(){
  delete process.env.TELLATIO_EPHEMERAL_MEDIA_AUTHORIZE;
  assert.equal(mediaRequest(undefined,true),undefined);
  assert.throws(()=>mediaRequest(JSON.stringify(request),true));
  process.env.TELLATIO_EPHEMERAL_MEDIA_AUTHORIZE="selected-day-media-in-memory-no-files";
  process.env.TELLATIO_WRITE_GUARD="enforce";process.env.TELLATIO_ALLOW_WRITES="0";
  assert.deepEqual(mediaRequest(JSON.stringify(request),true),request);
  for(const patch of [{file_bytes:0},{budget_bytes:-1},{formats:[]},{formats:["application/zip"]},{formats:["image/jpeg","image/jpeg"]},{since:1},{until:Date.now()/1000+86400},{path:"PRIVATE_PATH"}])assert.throws(()=>mediaRequest(JSON.stringify({...request,...patch}),true));
  assert.throws(()=>mediaRequest(JSON.stringify(request),false));
  let calls=0,overflow=false,short=false;
  const client={downloadMedia:async(media:any,params:any)=>{
    calls++;assert(!(media instanceof Api.Message));assert.equal(typeof params.outputFile,"object");assert.equal("path" in params.outputFile,false);
    if(media instanceof Api.MessageMediaPhoto)assert.equal(params.thumb.type,"y");
    params.outputFile.write(Buffer.from(overflow?[1,2,3,4,5]:short?[1,2]:[1,2,3,4]));params.outputFile.close();return undefined;
  }};
  const run=async(media:Api.TypeMessageMedia,extra:Record<string,unknown>={},policy=request)=>{
    const m=new Api.Message({id:9,date:172800,peerId:new Api.PeerChannel({channelId:long(42)}),message:"PRIVATE_CAPTION",media,...extra});
    const rows:Record<string,unknown>[]=[{id:9,mediaEvidence:{format:1,kind:"unsupported"}}];
    await historyAttachments(client,[m],rows,policy);return rows[0].mediaEvidence as any;
  };
  const fixtures=[];
  for(const [media,kind,mime] of [[photo(),"photo","image/jpeg"],[document("audio/ogg",true),"voice","audio/ogg"],[document("application/pdf"),"file","application/pdf"],[document("text/plain"),"file","text/plain"],[document("image/png"),"file","image/png"]] as const){
    const result=await run(media);assert.deepEqual(result,{format:1,kind:"attachment",id:"88",media_kind:kind,mime,bytes:4,data:"AQIDBA=="});assert(!JSON.stringify(result).includes("PRIVATE"));fixtures.push(result);
  }
  for(const media of [document("application/zip"),document("audio/ogg"),new Api.MessageMediaPhoto({photo:new Api.PhotoEmpty({id:long(88)})})]){const before=calls;await assert.rejects(run(media));assert.equal(calls,before);}
  for(const extra of [{noforwards:true}])await assert.rejects(run(photo(),extra));
  const ttl=photo();ttl.ttlSeconds=1;await assert.rejects(run(ttl));
  const spoiled=photo();spoiled.spoiler=true;await assert.rejects(run(spoiled));
  for(const policy of [{...request,file_bytes:3},{...request,budget_bytes:3},{...request,budget_bytes:0},{...request,formats:["text/plain"]}]){const before=calls;await assert.rejects(run(photo(),{},policy));assert.equal(calls,before);}
  const before=calls;assert.equal((await run(photo(),{date:172799})).kind,"unsupported");assert.equal(calls,before);
  overflow=true;await assert.rejects(run(photo()));overflow=false;short=true;await assert.rejects(run(photo()));short=false;
  let failed=false;try{await historyAttachments({downloadMedia:async()=>{throw new Error("PRIVATE_ERROR_CANARY");}},[new Api.Message({id:9,date:172800,peerId:new Api.PeerChannel({channelId:long(42)}),message:"",media:photo()})],[{id:9}],request);}catch(error){failed=true;assert(!String(error).includes("PRIVATE"));}assert(failed);
  if(process.argv.includes("--fixtures"))process.stdout.write(JSON.stringify(fixtures));
  else console.log("Ephemeral media: exact full-photo selection, voice/files, separate consent, UTC selection, bounded memory writer, metadata minimization, protected/unsupported/partial failure checks passed");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
