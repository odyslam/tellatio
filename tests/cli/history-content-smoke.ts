import assert from "node:assert/strict";
import { Api } from "telegram";
import { historyMedia } from "../../src/cli/history-content";

const long = (n: number) => BigInt(n) as any;
const text = (value: string) => new Api.TextWithEntities({ text: value, entities: [] });
const ready = new Api.MessageMediaWebPage({ webpage: new Api.WebPage({
  id: long(88), hash: 1, url: "https://example.invalid/private", displayUrl: "example.invalid",
  title: "PRIVATE_TITLE_CANARY", description: "PRIVATE_DESCRIPTION_CANARY", siteName: "PRIVATE_SITE", author: "PRIVATE_AUTHOR",
  photo: new Api.PhotoEmpty({id:long(7)}),
}) });
const poll = new Api.MessageMediaPoll({
  poll: new Api.Poll({id:long(99), question:text("PRIVATE_QUESTION_CANARY"), answers:[
    new Api.PollAnswer({text:text("PRIVATE_OPTION_ALPHA"),option:Buffer.from([1])}),
    new Api.PollAnswer({text:text("PRIVATE_OPTION_BETA"),option:Buffer.from([2])}),
  ],publicVoters:true}),
  results: new Api.PollResults({totalVoters:1,results:[new Api.PollAnswerVoters({option:Buffer.from([1]),voters:1})],recentVoters:[new Api.PeerUser({userId:long(1234567)})]}),
});
assert.equal(historyMedia(undefined),undefined);
assert.equal(historyMedia(new Api.MessageMediaEmpty()),undefined);
const preview:any=historyMedia(ready);
assert.equal(preview.kind,"link_ready");assert.equal(preview.auxiliary_media,true);
assert.equal(preview.title,"PRIVATE_TITLE_CANARY");assert.equal(preview.id,"88");assert.equal(preview.hash,1);
assert.ok(!JSON.stringify(preview).includes('PhotoEmpty'));
const voting:any=historyMedia(poll);
assert.equal(voting.kind,"poll");assert.equal(voting.minimal,false);assert.equal(voting.total_voters,1);
assert.deepEqual(voting.answers,[{text:"PRIVATE_OPTION_ALPHA",option:"01"},{text:"PRIVATE_OPTION_BETA",option:"02"}]);
assert.deepEqual(voting.results,[{option:"01",voters:1,chosen:false,correct:false}]);
assert.ok(!JSON.stringify(voting).includes('1234567'));assert.ok(!JSON.stringify(voting).includes('recentVoters'));
const empty=historyMedia(new Api.MessageMediaWebPage({webpage:new Api.WebPageEmpty({id:long(88)})}));
assert.deepEqual(empty,{format:1,kind:"link_empty",id:"88",url:""});
for(const page of [new Api.WebPagePending({id:long(88),date:172800}),new Api.WebPageNotModified({})])assert.deepEqual(historyMedia(new Api.MessageMediaWebPage({webpage:page})),{format:1,kind:"unsupported"});
for(const media of [new Api.MessageMediaPhoto({photo:new Api.PhotoEmpty({id:long(7)})}),new Api.MessageMediaDocument({}),new Api.MessageMediaDice({value:1,emoticon:"🎲"})])assert.deepEqual(historyMedia(media),{format:1,kind:"unsupported"});
poll.results.min=true;assert.equal((historyMedia(poll) as any).minimal,true);poll.results.min=false;
poll.results.totalVoters=undefined;assert.equal((historyMedia(poll) as any).total_voters,null);poll.results.totalVoters=1;
const content = [
  {text:"PRIVATE_CAPTION_CANARY",hasMedia:true,mediaType:ready.className,mediaEvidence:preview},
  {text:"",hasMedia:true,mediaType:poll.className,mediaEvidence:voting},
  {text:"PRIVATE_CAPTION_CANARY",hasMedia:true,mediaType:ready.className,mediaEvidence:empty},
  {text:"",hasMedia:false,action:new Api.MessageActionChatAddUser({users:[long(1234567)]}).className},
];
if(process.argv.includes("--fixtures"))process.stdout.write(JSON.stringify(content));
else console.log("History content: ephemeral link/poll fields, service constructor, unknown media and voter identity exclusion checks passed");
