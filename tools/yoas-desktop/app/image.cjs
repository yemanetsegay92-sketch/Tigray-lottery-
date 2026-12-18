'use strict';
const {spawn} = require('node:child_process');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const script = readFileSync(path.join(__dirname,'normalize.ps1'),'utf8');
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32','WindowsPowerShell','v1.0','powershell.exe');
const LIMIT = 8_000_000;

function dimensions(data) {
  if (data.length > LIMIT || data.length < 24) return false;
  const valid = (a,b) => a && b && a*b <= 16_000_000;
  if (data.subarray(0,8).toString('hex') === '89504e470d0a1a0a' && data.toString('ascii',12,16) === 'IHDR')
    return !!valid(data.readUInt32BE(16),data.readUInt32BE(20));
  if (data.readUInt16BE(0) !== 0xffd8) return false;
  let p = 2;
  while (p+9 < data.length && data[p] === 0xff) {
    const marker = data[p+1], len = data.readUInt16BE(p+2);
    if (len < 2 || p+len+2 > data.length) return false;
    if ([0xc0,0xc1,0xc2].includes(marker))
      return !!valid(data.readUInt16BE(p+5),data.readUInt16BE(p+7));
    if (marker === 0xda) break;
    p += 2 + len;
  }
  return false;
}

// Bound input before decoding. Discard filenames, EXIF, appended data and the original file.
function normalize(data) {
  if (!dimensions(data)) return Promise.reject(new Error('image'));
  return new Promise((resolve,reject) => {
    const child = spawn(powershell, ['-NoProfile','-NonInteractive','-Command',script],
      {windowsHide:true,stdio:['pipe','pipe','ignore'],timeout:15000});
    const buffers = [];
    let length = 0;
    child.on('error',() => reject(new Error('image')));
    child.stdin.on('error',() => {});
    child.stdout.on('data', b => {
      length += b.length;
      if (length > LIMIT) child.kill();
      else buffers.push(b);
    });
    child.on('close',code => {
      const result = Buffer.concat(buffers);
      if (code || length > LIMIT || !dimensions(result)) reject(new Error('image'));
      else resolve(result);
    });
    child.stdin.end(data);
  });
}
module.exports = {normalize, dimensions, LIMIT, powershell};
