'use strict';
const {chromium,expect}=require('@playwright/test');
const {mkdirSync}=require('node:fs');
const {join}=require('node:path');
async function verify(url){
  const origin=new URL(url).origin;
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))throw Error('Local test required');
  const browser=await chromium.launch({headless:true});
  const errors=[];
  try{
    const page=await browser.newPage({viewport:{width:1370,height:905}});
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?
      route.continue():route.abort());
    await page.goto(url);
    await expect(page.locator('#mode')).toHaveText('Connected');
    await expect(page.locator('#rows .row')).toHaveCount(2);
    await expect(page.locator('#rows')).toContainText('ሓጎስ ፈተና');
    await page.locator('#rows .row').filter({hasText:'Fiction Sample'}).click();
    await expect(page.locator('.picture img')).toHaveJSProperty('naturalWidth',560);
    await expect(page.locator('#detail')).toContainText('••• ••• 0001');
    const dir=join(__dirname,'..','..','test-results');
    mkdirSync(dir,{recursive:true});
    await page.screenshot({path:join(dir,'yoas-dashboard.png'),fullPage:true});
    await page.getByRole('button',{name:'Show',exact:true}).click();
    await expect(page.locator('#detail')).toContainText('090 000 0001');
    await page.locator('#toggle').click();
    await expect(page.locator('#mode')).toHaveText('Sync stopped');
    await page.locator('#language').click();
    await expect(page.locator('html')).toHaveAttribute('lang','ti');
    await expect(page.locator('#toggle')).toHaveText('ምውህሃድ ጀምር');
    await page.locator('#toggle').click();
    await expect(page.locator('#mode')).toHaveText('ተራኺቡ');
    await page.locator('#language').click();
    await expect(page.locator('#mode')).toHaveText('Connected');
    await expect(page.locator('#clipboard')).toHaveAttribute('href',/^\/[a-f0-9]{64}$/);
    await page.setViewportSize({width:390,height:844});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(errors).toEqual([]);
  } finally {await browser.close();}
}
// This separate recording only observes the loopback dashboard.
// All changes to inbox data originate from the HTTP webhook fixture.
async function record(url,deliver){
  const origin=new URL(url).origin;
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))throw Error('Local test required');
  const dir=join(__dirname,'..','..','test-results');
  const browser=await chromium.launch({headless:true});
  const size={width:1360,height:998};
  const context=await browser.newContext({viewport:size,recordVideo:{dir,size}});
  try {
    const page=await context.newPage();
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?
      route.continue():route.abort());
    await page.goto(url);
    await expect(page.locator('#mode')).toHaveText('Connected');
    await expect(page.locator('#rows .row')).toHaveCount(0);
    await page.locator('.brand span').evaluate(label=>{
      label.textContent+='   /   LOCAL TEST · Fictional data · Telegram simulated';
    });
    const hold=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    await hold(1300);
    for(const [index,kind] of ['name','photo','number','secondNumber','secondName','secondPhoto','repeat'].entries()){
      await deliver(kind);
      const row=page.locator('#detail');
      if(index===0)await expect(row).toContainText('ሓጎስ ፈተና');
      if(index===1||index===5)await expect(row.locator('img')).toHaveJSProperty('naturalWidth',index===1?560:280);
      if(index===2||index===5)await expect(row).toContainText('Matched');
      if(index===3)await expect(page.locator('#rows .row')).toHaveCount(2);
      if(index===4)await expect(row).toContainText('Fiction Sample');
      if(index===6)await expect(row).toContainText('Duplicates skipped · 1');
      await hold(index===2||index===6?2500:1250);
    }
    await expect(page.locator('#rows .row .matched')).toHaveCount(2);
    await page.screenshot({path:join(dir,'yoas-rehearsal.png'),fullPage:true});
    const video=page.video();
    await context.close();
    await video.saveAs(join(dir,'yoas-rehearsal.webm'));
  }finally{await browser.close();}
}
async function verifyBridge(url){
  const origin=new URL(url).origin;
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))throw Error('Local test required');
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1360,height:1040}});
    await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
    await page.goto(url);
    await expect(page.locator('#rows .row')).toHaveCount(2);
    await page.locator('#rows .row').filter({hasText:'Fiction Sample'}).click();
    await expect(page.locator('#toggle')).toHaveText('Stop sync');
    await expect(page.locator('#lastSync')).toContainText('Last sync');
    await expect(page.locator('#detail')).toContainText('30.00 ETB');
    await expect(page.locator('#detail')).toContainText('3 tickets requested');
    await expect(page.locator('#detail')).toContainText('Submitted for verification');
    await expect(page.locator('.picture img')).toHaveJSProperty('naturalWidth',1150);
    await page.screenshot({path:join(__dirname,'..','..','test-results','bridge-review.png'),fullPage:true});
    await page.locator('#rows .row').filter({hasText:'ሓጎስ ፈተና'}).click();
    await expect(page.locator('#detail')).toContainText('20.00 ETB');
    await expect(page.locator('#detail')).toContainText('Original receipt retained privately');
    await page.locator('#language').click();
    await expect(page.locator('#detail')).toContainText('2 ዝተሓተቱ ትኬታት');
  }finally{await browser.close();}
}
async function verifyPilot(url){
  const origin=new URL(url).origin;
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))throw Error('Local test required');
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1360,height:1060}});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
    await page.goto(url);
    await expect(page.locator('#mode')).toHaveText('Connected');
    await expect(page.locator('#privacy')).toContainText('Automatic submission requested');
    await expect(page.locator('#detail')).toContainText('Restricted checkout · test 222');
    await expect(page.locator('#detail')).toContainText('Submitted for verification');
    await expect(page.locator('#detail')).toContainText('30.00 ETB');
    await expect(page.locator('#detail')).toContainText('3 tickets requested');
    await expect(page.locator('#detail')).toContainText('••• ••• 0002');
    await expect(page.locator('.picture img')).toHaveJSProperty('naturalWidth',1150);
    await page.locator('.brand span').evaluate(x=>{x.textContent+='   /   LOCAL EMULATOR · Fictional data';});
    await page.screenshot({path:join(__dirname,'..','..','test-results','yoas-secure.png'),fullPage:true});
    await page.locator('#language').click();
    await expect(page.locator('#detail')).toContainText('3 ዝተሓተቱ ትኬታት');
    await expect(page.locator('#detail')).toContainText('ውሱን ሕቶ · test 222');
    await page.setViewportSize({width:390,height:844});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(errors).toEqual([]);
  }finally{await browser.close();}
}
module.exports={verify,record,verifyBridge,verifyPilot};
