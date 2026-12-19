'use strict';
const {parse} = require('./parse.cjs');
const {createHash, randomUUID} = require('node:crypto');

const WINDOW = 30 * 60, TTL = 24 * 3600;
const now = () => Math.floor(Date.now() / 1000);
const hash = data => createHash('sha256').update(data).digest('hex');
const distinct = a => [...new Set(a)];
const keyName = s => s.normalize('NFC').toLowerCase().replace(/’/g, "'");
const fresh = (since=now()) => ({
  since, running:true, serial: 0, duplicates: 0, rows: [], seen: {}, fingerprints: {}
});

function summarize(row) {
  const names = [...new Map(row.parts.flatMap(p => p.names).map(n => [keyName(n), n])).values()];
  const phones = distinct(row.parts.flatMap(p => p.phones));
  const images = row.parts.filter(p => p.image).map(p => p.image.id);
  const flags = new Set([...row.flags, ...row.parts.flatMap(p => p.flags)]);
  if (names.length > 1) flags.add('names');
  if (phones.length > 1) flags.add('phones');
  if (images.length > 1) flags.add('images');
  const state = row.closed ? 'closed' : flags.size ? 'review' :
    names.length && phones.length && images.length ? 'matched' : 'waiting';
  const timeline = row.parts.map(p => ({
    at:p.at, kinds:[p.image && 'image', p.names.length && 'name', p.phones.length && 'phone',
      p.flags.length && 'alert'].filter(Boolean)
  }));
  return { id:row.id, number:row.number, chat:row.chat, at:row.last, names, phones, images,
    documents:row.parts.filter(p=>p.image && !p.image.data).map(p=>p.image.id),
    bridge:row.bridge && {pilot:row.bridge.pilot,status:row.bridge.status,amountMinor:row.bridge.amountMinor,quantity:row.bridge.quantity},
    flags:[...flags], timeline, state, version:row.version, repeats:row.repeats };
}

function expire(db, time=now()) {
  const cutoff = time - TTL;
  let changed = false;
  for (const map of [db.seen, db.fingerprints]) {
    for (const [key, value] of Object.entries(map)) {
      if (value.at <= cutoff) { delete map[key]; changed = true; }
    }
  }
  db.rows = db.rows.filter(row => {
    if (row.first <= cutoff) { changed = true; return false; }
    if (!row.closed && !row.expired && time - row.first > WINDOW) {
      row.expired = true;
      row.timedOut = true;
      if (summarize(row).state === 'waiting') row.flags.push('timeout');
      row.version++;
      changed = true;
    }
    return true;
  });
  return changed;
}

function close(db, id, version) {
  const row = db.rows.find(r => r.id === id);
  if (!row || row.closed || row.version !== version) return false;
  row.closed = true;
  row.version++;
  return true;
}

function invalidate(db, scope, ids, reason) {
  // A Telegram edit cannot silently change a previously reviewed match.
  // Remove the superseded data, including its photo. Keep the replay guard.
  for (const row of db.rows) {
    if (row.scope !== scope) continue;
    const filtered = row.parts.filter(p => !ids.includes(p.mid));
    if (filtered.length === row.parts.length) continue;
    row.parts = filtered;
    if(row.bridge)row.bridge={status:row.bridge.status,pilot:row.bridge.pilot};
    row.flags.push(reason);
    row.closed = false;
    row.timedOut = false;
    row.expired = true;
    row.version++;
  }
}

function roomForImage(db,image,time=now()) {
  const used=db.rows.reduce((sum,r)=>r.first<=time-TTL ? sum :
    sum+r.parts.reduce((n,p)=>n+(p.image?.size||0),0),0);
  const size=(image.document?0:image.bytes.length)+(image.original?.length||0);
  return used+size<=32_000_000 ? size : null;
}

function accept(db, scope, message, image, imageError) {
  const mid = message.message_id, at = message.date;
  const event = scope + ':' + mid;
  if (db.seen[event]) { db.duplicates++; return; }
  const part = {mid, at, ...(message.fields || parse(message.text || message.caption))};
  if(message.source){part.source=message.source;part.batch=message.batch;}
  if (imageError) part.flags.push(imageError);
  if (!part.names.length && !part.phones.length && !part.flags.length && !image) return;
  // Incoming Telegram messages can be delayed together while the PC is offline.
  // Evaluate the matching interval using original send times, even across polling batches.
  let row = db.rows.findLast(r => r.scope === scope);
  if (row?.closed || (row?.expired && !row.timedOut)) row = null;
  if (row && Math.max(at, row.last) - Math.min(at, row.first) > WINDOW) {
    row.expired = true;
    if (summarize(row).state === 'waiting') row.flags.push('timeout');
    row.version++;
    row = null;
  }
  if (row?.timedOut) {
    row.timedOut = row.expired = false;
    row.flags = row.flags.filter(flag => flag !== 'timeout');
  }
  const existing = row && summarize(row);
  db.seen[event] = {at};
  if (image) {
    const keys = image.bytes ? [hash(image.original||image.bytes)] : [];
    if (image.unique) keys.push(hash('telegram:' + image.unique));
    const previous = keys.map(key => db.fingerprints[key]).find(Boolean);
    if (previous) {
      db.duplicates++;
      if (previous.row !== row?.id) part.flags.push('reused');
    } else if (!image.bytes) part.flags.push('imageError');
    else {
      const size=roomForImage(db,image);
      if (size===null) part.flags.push('storage');
      else {
        part.image = {id:randomUUID(), size, data:image.document?null:image.bytes.toString('base64')};
        if(image.original)part.image.original=image.original.toString('base64');
        part.keys = keys;
      }
    }
  }
  const redundant = existing && !part.image && !part.flags.length &&
    part.names.every(n => existing.names.some(other => keyName(other) === keyName(n))) &&
    part.phones.every(p => existing.phones.includes(p));
  if (redundant) {
    if (!image) db.duplicates++;
    row.repeats++;
    row.version++;
    return;
  }
  // Retain overflow originals separately. Both groups need human review.
  if (row && row.parts.length>=20 && part.image?.original) {
    if (!row.flags.includes('limit')) row.flags.push('limit');
    row.version++;
    part.flags.push('limit');
    row=null;
  }
  if (!row) {
    row = {id:randomUUID(), number:++db.serial, scope, chat:hash(scope).slice(0,6).toUpperCase(),
      first:at, last:at, parts:[], flags:[], closed:false, expired:false, version:0, repeats:0};
    db.rows.push(row);
  }
  if (row.parts.length >= 20) {
    if (!row.flags.includes('limit')) row.flags.push('limit');
  } else {
    for (const key of part.keys || []) db.fingerprints[key] = {at, row:row.id};
    delete part.keys;
    row.parts.push(part);
    row.first = Math.min(row.first, at);
    row.last = Math.max(row.last, at);
  }
  row.version++;
}

module.exports = {fresh, now, expire, accept, invalidate, summarize, close, TTL, WINDOW, hash, roomForImage};
