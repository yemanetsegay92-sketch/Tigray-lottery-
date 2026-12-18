'use strict';
const {createHmac} = require('node:crypto');
const windowSeconds = 300;
const intro = 'DEMO ONLY · Send a sample picture and fictional details within 5 minutes, together or separately. Example: Demo Guest 0900000000. No real receipts or personal data. /cancel ends the test.';
const stop = 'Demo stopped. Send /demo to start over.';
const done = 'DEMO ONLY · Sample image, name and phone format matched in this chat. No payment verified. No ticket issued.';

function classify(m) {
  const text = (m.text || m.caption || '').trim();
  if (text === '/demo') return 'start';
  if (text === '/cancel') return 'cancel';
  const image = !!(m.photo?.length || /^image\/(png|jpeg|webp)$/i.test(m.document?.mime_type || ''));
  if (m.media_group_id) return 'ambiguous';
  const details = /^[\p{L}\p{M}][\p{L}\p{M} .’'-]{1,79}\s+(?:0|\+251)[79]\d{8}$/u.test(text);
  if (image && text && !details) return 'invalid';
  if (image) return details ? 'both' : 'image';
  return details ? 'details' : 'invalid';
}

async function receive(m, {adminDb, adminTelegram, secret, now}) {
  const connection = m.business_connection_id;
  const chat = m.chat?.id;
  if (!secret || !connection || m.chat?.type !== 'private' || !Number.isSafeInteger(chat) ||
      m.from?.id !== chat || m.from.is_bot || m.sender_business_bot || m.forward_origin ||
      !Number.isSafeInteger(m.message_id) || m.message_id <= 0 ||
      !Number.isSafeInteger(m.date) || m.date < now-windowSeconds || m.date > now+30) return;
  const kind = classify(m);
  const key = createHmac('sha256',secret).update(JSON.stringify([connection,chat])).digest('hex');
  const db = adminDb();
  const ref = db.collection('telegramChatDemo').doc(key);
  // Keep only progress and retry markers. Never save text, images, or Telegram file IDs.
  const response = await db.runTransaction(async tx => {
    const previous = (await tx.get(ref)).data();
    const active = previous && previous.until > now;
    if (active && previous.seen.includes(m.message_id)) return;
    if (kind === 'start') {
      if (active && m.message_id <= previous.start) return;
      tx.set(ref,{start:m.message_id,until:now+windowSeconds,seen:[m.message_id],part:'empty'});
      return intro;
    }
    if (!active || previous.part === 'closed' || m.message_id <= previous.start) return;
    const state = {...previous,seen:[...previous.seen,m.message_id],part:'closed'};
    let reply = stop;
    if (kind === 'ambiguous' || kind === previous.part || (kind === 'both' && previous.part !== 'empty')) {
      reply = 'Multiple samples detected. Nothing matched. Send /demo and try one sample at a time.';
    } else if (kind !== 'cancel' && state.seen.length < 10) {
      if (kind === 'invalid') {
        state.part = previous.part;
        reply = 'Use one sample picture and fictional details like Demo Guest 0900000000.';
      } else if (kind === 'both' || previous.part !== 'empty') {
        reply = done;
      } else {
        state.part = kind;
        reply = kind === 'image' ? 'Demo image received. Send a fictional name and phone number.' :
          'Demo details received. Send a sample picture.';
      }
    }
    tx.set(ref,state);
    return reply;
  });
  if (!response) return;
  const current = await adminTelegram('getBusinessConnection',{business_connection_id:connection});
  if (current?.id !== connection || !current.is_enabled || !current.rights?.can_reply ||
      current.user?.id === chat) return;
  await adminTelegram('sendMessage',{business_connection_id:connection,chat_id:chat,text:response});
}
module.exports = {receive};
