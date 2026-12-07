'use strict';
const {test,expect}=require('@playwright/test');
const {assertLocalEmulatorEnvironment}=require('../../lib/local-emulator-guard');

assertLocalEmulatorEnvironment();

test('assigned Lottery Admin can add, edit and remove awards across reloads',async({page})=>{
 const origin='http://127.0.0.1:4174';
 const externalRequests=[];
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.hostname==='127.0.0.1')return route.continue();
  externalRequests.push(url.origin);
  return route.abort();
 });
 await page.goto(`${origin}/local-login`);
 await page.getByRole('button',{name:/standard\.admin\.local@tigray\.test/i}).click();
 await page.waitForURL(`${origin}/admin/lottery.html`);

 async function openAwards(){
  await expect(page.locator('html')).toHaveClass(/admin-verified/);
  await page.locator('#workspaceNav [data-view="awards"]').click();
 }

 async function saveAwards(){
  const [response]=await Promise.all([
   page.waitForResponse(response=>new URL(response.url()).pathname==='/api/admin/approvals'&&
    response.request().method()==='POST'&&response.request().postDataJSON()?.action==='save-lottery-awards'),
   page.getByRole('button',{name:'Save awards',exact:true}).click()
  ]);
  const result=await response.json();
  expect(response.status(),result.error).toBe(200);
  await expect(page.locator('#awardsMessage')).toHaveText('Winner awards saved.');
 }

 const awards=page.locator('#awardsEditor .award-input');
 const add=page.getByRole('button',{name:'+ Add award',exact:true});
 const remove=page.locator('#awardsEditor').getByRole('button',{name:'Remove',exact:true});
 await openAwards();
 while(await remove.count()>1)await remove.last().click();
 await awards.first().fill('First prize: 10,000 ብር');
 await add.click();
 await awards.nth(1).fill('Second prize: 5,000 ብር');
 await add.click();
 await awards.nth(2).fill('Third prize: 2,000 ብር');
 await saveAwards();

 await page.reload();
 await openAwards();
 await expect(awards).toHaveCount(3);
 await expect(awards.nth(0)).toHaveValue('First prize: 10,000 ብር');
 await expect(awards.nth(1)).toHaveValue('Second prize: 5,000 ብር');
 await expect(awards.nth(2)).toHaveValue('Third prize: 2,000 ብር');
 await awards.nth(0).fill('Edited first prize');
 await remove.nth(1).click();
 await saveAwards();

 await page.reload();
 await openAwards();
 await expect(awards).toHaveCount(2);
 await expect(awards.nth(0)).toHaveValue('Edited first prize');
 await expect(awards.nth(1)).toHaveValue('Third prize: 2,000 ብር');
 expect(externalRequests).toEqual([]);
});
