'use strict';
const {adminDb}=require('../../api/telegram/_lib');
const {settings}=require('./settings.cjs');
const {queue}=require('./queue.cjs');

// One paired desktop. No tokens in URLs, CORS, redirects, logs or response errors.
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  const fail=code=>res.status(code).json({ok:false});
  if(req.method!=='POST')return fail(405);
  try {
    const dedicated=req.body?.scope==='dan-mart-round-4';
    const env=dedicated?require('../dan-mart/telegram.cjs').telegramEnv():process.env;
    const cfg=env&&settings(env,{accountMailbox:dedicated&&!!env.DM4_CONNECTION_PIN});
    if(!cfg)return fail(404);
    if(req.headers.origin || !cfg.authorize(req.headers.authorization))return fail(401);
    if(req.headers['content-type']!=='application/json'||Number(req.headers['content-length'])>1024)
      return fail(400);
    const input=req.body;
    if(!input || !['next','ack','chunk'].includes(input.op))return fail(400);
    if(input.op!=='next' && (![input.id,input.box].every(s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s))||
       !/^[a-f0-9]{32}$/.test(input.version) || ![...cfg.chats.values()].includes(input.box)))return fail(400);
    if(input.op==='chunk'&&(!Number.isInteger(input.index)||input.index<0||input.index>=16))return fail(400);
    const db=adminDb();
    if(!dedicated&&input.op==='next'&&input.sweep===true&&require('./pilot.cjs').pilot())
      await require('./proof-store.cjs').sweep(db);
    const result=await queue(db,cfg).handle(input);
    return res.status(200).json(result);
  } catch {
    return fail(503);
  }
};
