'use strict';
const {settings,seconds,TTL,LIMIT}=require('./settings.cjs');
const {queue}=require('./queue.cjs');
const {pilot,grantRef,permitted}=require('./pilot.cjs');
const {parse}=require('../../tools/yoas-desktop/app/parse.cjs');
const positive=n=>Number.isSafeInteger(n)&&n>0;

// Never log request URLs, Telegram errors, message text, file paths or IDs.
function reader(token,transport=fetch) {
  async function read(method,body) {
    const r=await transport('https://api.telegram.org/bot'+token+'/'+method,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
      redirect:'error',signal:AbortSignal.timeout(6000)
    });
    if(r.status===400||r.status===403||r.status===404)return null;
    if(!r.ok)throw Error('Telegram unavailable');
    const data=await r.json();
    if(!data.ok)throw Error('Telegram unavailable');
    return data.result;
  }
  async function download(file) {
    if(!file.file_id || file.file_size>LIMIT || file.width*file.height>16000000)return null;
    const info=await read('getFile',{file_id:file.file_id});
    if(!info || info.file_size>LIMIT ||
      !/^(?:[a-z0-9_-]+\/)+[a-z0-9_-]+\.[a-z0-9]+$/i.test(info.file_path||'')) return null;
    const r=await transport('https://api.telegram.org/file/bot'+token+'/'+info.file_path,{
      redirect:'error',signal:AbortSignal.timeout(10000)
    });
    if(r.status===404)return null;
    if(!r.ok)throw Error('File service unavailable');
    if(Number(r.headers.get('content-length'))>LIMIT){await r.body?.cancel();return null;}
    const parts=[];
    let size=0;
    for await(const b of r.body) {
      size+=b.length;
      if(size>LIMIT)return null;
      parts.push(b);
    }
    if(!size || (info.file_size && size!==info.file_size)) throw Error('Incomplete file');
    return Buffer.concat(parts);
  }
  return {
    connection:id=>read('getBusinessConnection',{business_connection_id:id}),
    download
  };
}
function media(m,allowPdf) {
  if(allowPdf&&m.document?.mime_type==='application/pdf')return m.document;
  if(m.photo?.length)return m.photo.reduce((a,b)=>a.width*a.height>=b.width*b.height?a:b);
  if(!m.animation && m.document && (/^image\//i.test(m.document.mime_type)||
    /\.(png|jpe?g|webp|gif|heic)$/i.test(m.document.file_name)))return m.document;
}

// True means this update is fully consumed. A scoped chat never falls through
// to the command-based demo, including on ignored input or a disabled connection.
async function receive(update,{adminDb,adminBotToken,api,env=process.env,scope:sourceScope}) {
  const accountMailbox=sourceScope==='dan-mart-round-4'&&!!env.DM4_CONNECTION_PIN;
  const cfg=settings(env,{accountMailbox});
  if(!cfg)return false;
  const m=update.business_message||update.edited_business_message||update.deleted_business_messages;
  const chat=m?.chat?.id,connection=m?.business_connection_id;
  if(accountMailbox){
    if(typeof connection!=='string'||require('./settings.cjs').sha(connection)!==env.DM4_CONNECTION_PIN)return false;
    if(!positive(chat)||chat===cfg.owner)return true;
  }else if(!cfg.chats.has(chat))return false;
  if(m.chat.type!=='private'||typeof connection!=='string'||!connection||connection.length>256)return true;
  const deletion=!!update.deleted_business_messages,edit=!!update.edited_business_message;
  const now=seconds();
  if(!deletion && (m.from?.id!==chat||m.from.is_bot!==false||m.sender_business_bot||m.sender_chat||
      !positive(m.message_id)||!positive(m.date)||m.date<=now-TTL||m.date>now+30))return true;
  if(!deletion&&!edit&&(m.via_bot||m.guest_query_id||m.is_from_offline||m.message_thread_id||
    m.forward_origin||m.external_reply||m.has_protected_content||m.ephemeral_message_id||
    m.is_paid_post||/^\s*\//.test(m.text||m.caption||'')))return true;
  const fields=parse(m.text||m.caption);
  const purchase=pilot(env);
  const image=media(m,sourceScope==='dan-mart-round-4'||!!purchase||env.YOAS_BRIDGE_LAB==='true'&&env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8080'&&env.GCLOUD_PROJECT==='demo-yoas-intake');
  if(!deletion&&!edit&&!image&&!fields.names.length&&!fields.phones.length&&!fields.flags.length)return true;

  const source=api||reader(adminBotToken());
  const current=await source.connection(connection);
  if(!current?.is_enabled||current.id!==connection||current.user?.id!==cfg.owner)return true;
  const db=adminDb(),q=queue(db,cfg);
  const box=cfg.chats.get(accountMailbox?'account':chat),scope=cfg.label('conversation',connection,chat);
  const identity=mid=>cfg.label('message',scope,mid);
  const batch=purchase&&permitted(purchase,(await grantRef(db).get()).data(),edit||deletion?now:m.date)
    ?purchase.batch:null;
  if(!deletion&&!edit&&purchase&&!batch&&m.document?.mime_type==='application/pdf')return true;
  if(deletion||edit) {
    const ids=deletion?m.message_ids:[m.message_id];
    if(!Array.isArray(ids)||ids.length>1000)throw Error('Invalid withdrawal');
    for(let start=0;start<ids.length;start+=8) {
      await Promise.all(ids.slice(start,start+8).filter(positive).map(mid=>
        q.put(box,identity(mid),{kind:deletion?'deleted':'edited',scope,mid,date:now,batch})));
    }
    return true;
  }
  const id=identity(m.message_id);
  if(await q.exists(box,id))return true;
  const event={kind:'message',scope,mid:m.message_id,date:m.date,fields,...(batch?{batch}:{})};
  let photo;
  if(image){
    photo=await source.download(image);
    if(!photo)event.fields.flags.push('imageError');
    else if(image.file_unique_id)event.unique=cfg.label('image',image.file_unique_id);
  }
  await q.put(box,id,event,photo);
  return true;
}
module.exports={receive,reader};
