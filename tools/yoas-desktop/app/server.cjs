'use strict';
const {createServer} = require('node:http');
const {randomBytes} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {spawn} = require('node:child_process');
const path = require('node:path');
const {summarize,close,expire} = require('./inbox.cjs');
const {powershell} = require('./image.cjs');

const root = path.join(__dirname,'..');
const read = name => readFileSync(path.join(root,name),'utf8');
const nonce = () => randomBytes(32).toString('hex');

function makeServer(store,sync) {
  let worker, base, busy=false;
  const key = nonce(), clipboard = '/'+nonce();
  const assets = new Map([
    ['/', ['text/html', read('public/index.html')]],
    ['/app.js', ['text/javascript', read('public/app.js')]],
    ['/desk.css', ['text/css', read('public/desk.css')]],
    [clipboard, ['text/html', read('public/clipboard.html')]]
  ]);
  function capture(res) {
    const child = worker = spawn(powershell,['-NoProfile','-NonInteractive','-STA','-Command',read('Desk/capture.ps1')],
      {windowsHide:true,timeout:62000,stdio:['ignore','pipe','ignore']});
    res.writeHead(200,{'Content-Type':'application/x-ndjson'});
    child.stdout.pipe(res,{end:false});
    res.on('close',()=>{if(worker===child) child.kill();});
    const finish=()=>{if(worker===child) worker=null;res.end();};
    child.once('error',finish);
    child.once('close',finish);
  }
  const server = createServer(async (req,res)=>{
    const end = (code,body='',mime='text/plain')=>{
      res.writeHead(code,{'Content-Type':mime+(mime.startsWith('image/')?'':'; charset=utf-8')});
      res.end(body);
    };
    const json = data => end(200,JSON.stringify(data),'application/json');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; connect-src 'self'; img-src blob: data:; " +
      (req.url === clipboard ? "style-src 'unsafe-inline'; script-src 'unsafe-inline'" : "style-src 'self'; script-src 'self'"));
    if (req.headers.host !== base?.slice(7) || (req.headers.origin && req.headers.origin !== base)) return end(403);
    if (req.method==='GET' && assets.has(req.url)) {
      const [mime,body] = assets.get(req.url);
      return end(200,body,mime);
    }
    if (req.method==='POST' && req.headers.origin===base && req.url===clipboard &&
        req.headers['x-desk']===clipboard.slice(1) && !worker && process.platform==='win32')
      return capture(res);
    if (req.headers['x-desk']!==key) return end(403);
    if (req.method==='GET') {
      purge();
      if (req.url==='/state') {
        return json({...sync.state,status:store.status, clipboard, revision:store.revision,
          duplicates:store.data.duplicates,rows:store.data.rows.map(summarize).sort((a,b)=>b.at-a.at||b.number-a.number)});
      }
      if (req.url.startsWith('/image/')) {
        for(const row of store.data.rows) {
          const part=row.parts.find(p=>p.image?.id===req.url.slice(7));
          if (part?.image.data) return end(200,Buffer.from(part.image.data,'base64'),'image/png');
        }
      }
      return end(404);
    }
    if (req.method!=='POST' || req.headers.origin!==base) return end(403);
    if (store.failed || busy) return end(409);
    busy=true;
    try {
      if (req.headers['content-type']!=='application/json') return end(403);
      let source='';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        source+=chunk;
        if (source.length>2048) return end(413);
      }
      const args=JSON.parse(source);
      if(req.url==='/sync' && typeof args.running==='boolean') {
        sync.set(args.running);
      } else if (req.url==='/close') {
        let ok;
        store.commit(()=>{ok=close(store.data,args.id,args.version);});
        if (!ok) return end(409);
      } else if (req.url==='/clear' && args.revision===store.revision) {
        store.clear();
      } else return end(409);
      json({ok:true});
    } catch { end(400); }
    finally {busy=false;}
  });
  function purge() {
    if (expire(store.data)) {
      try {store.commit(()=>{});} catch {sync.shutdown();store.connection('storage');store.revision++;}
    }
  }
  const timer = setInterval(purge,30000);
  timer.unref();
  return {
    start() {
      return new Promise((resolve,reject)=>{
        server.once('error',reject);
        server.listen(0,'127.0.0.1',()=>{
          base='http://127.0.0.1:'+server.address().port;
          resolve(base+'/#'+key);
        });
      });
    },
    stop() {
      clearInterval(timer);
      worker?.kill();
      server.close();
      server.closeAllConnections();
    }
  };
}
module.exports={makeServer};
