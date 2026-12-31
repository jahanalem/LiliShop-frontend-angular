// Opt-in local bridge for D2bHttpsGuestOrderApi only. Use the isolated lockfile export,
// Playwright Core 1.66.1, a fresh disposable SQL/Redis fixture and no debug output.
// FIXTURE_ROOT is the per-run temporary directory and KEYS the local translation seed.
// All guest, account and order calls hit the test server directly. No screenshots,
// traces, persistent profiles or credentials in files, task results or process arguments.
'use strict';
const os=require('node:os');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),{chromium}=require('playwright-core');
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
let stage='DESCRIPTOR', lastStatus=0, browser, passed=0, guestRequests=0;
function check(value) { if(!value)throw Error('assertion'); }
function ok(tag){passed++;console.log('PASS',tag)}
async function waitFor(file) {for(let n=0;n<360;n++){if(fs.existsSync(file))return; await delay(500)} throw Error('missing');}
async function run(){
 check(process.platform==='win32' && !process.env.DEBUG && !process.env.PWDEBUG);
 const marker=fs.realpathSync(process.env.FIXTURE_ROOT);
 const relative=path.relative(fs.realpathSync(os.tmpdir()),marker);
 check(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative));
 const file=path.join(marker,'browser-ready.json');
 await waitFor(file);
 check(!fs.existsSync(path.join(marker,'browser-finished.txt'))&&Date.now()-fs.statSync(file).mtimeMs<12*60*1000);
 const f=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
 const {origin,pipe,spki}=f;
 check(/^https:\/\/localhost:\d+$/.test(origin)&&/^[A-Za-z0-9_][A-Za-z0-9_.-]{1,120}$/.test(pipe)&&/^[A-Za-z0-9+/]{43}=$/.test(spki));
 const fixtures=JSON.parse(fs.readFileSync(process.env.KEYS,'utf8').replace(/^\uFEFF/,''));
 const entries=Object.fromEntries(fixtures.filter(x=>x.Culture==='en').map(x=>[x.Key,x.Value]));
 const key='__Host-LiliShopOrder';
 const api=origin+'/api/', root=api+'guest/orders/', reads=[];
 let forbidden=false, errors=0;
 function receive(setup=false) {
  return new Promise((resolve,reject)=>{
    const socket=net.connect('\\\\.\\pipe\\'+pipe);
    let value='',done=false;
    const failure=(reason)=>{if(!done){done=true;socket.destroy();reject(reason instanceof Error?reason:Error('delivery'))}};
    socket.setTimeout(15000,failure);
    socket.setEncoding('utf8');
    socket.on('error',failure).on('data',chunk=>{
      value+=chunk;
      if(value.length>16384)return failure();
      if(setup) {
        try {
          const parsed=JSON.parse(value);
          done=true;socket.destroy();resolve(parsed);
        } catch { /* Wait for another chunk */ }
      }
      if(!setup&&value.length>=8) {
        if(!/^\d{8}$/.test(value))return failure();
        done=true;socket.destroy(); reads.push(value); resolve(value);
      }
    });
    socket.on('close',()=>{if(setup&&value.length&&!done){try{done=true;resolve(JSON.parse(value))}catch{reject(Error('setup'))}}else failure()});
  });
 }

 browser=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true,
  chromiumSandbox:true, args:['--ignore-certificate-errors-spki-list='+spki,
    '--no-first-run','--disable-sync','--disable-background-networking','--disable-crash-reporter','--disable-breakpad',
    '--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost','--no-proxy-server']});

 stage='SETUP';
 const {first,second,account}=await receive(true);
 stage="SETUP_VALUES";
 check(first.reference && first.email && second.reference && second.email && account.email && account.password);
 const endpoint=(p)=>origin+p;
 async function client(){
  const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,viewport:{width:1280,height:940}});
  const page=await context.newPage();
  page.setDefaultTimeout(10500);
  await page.addInitScript(()=>{
    localStorage.setItem('ls-lang',JSON.stringify({code:'en',dir:'ltr',source:'user'}));
    localStorage.setItem('basket_id',JSON.stringify('synthetic-only'));
  });
  await context.route('**/*',async r=>{
    const req=r.request(),url=new URL(req.url()),p=url.pathname;
    if(url.origin!==origin) {if(/stripe|paypal/i.test(url.host))forbidden=true;return r.abort();}
    if(p.startsWith('/api/guest/orders/')){
      guestRequests++;
      if(url.search)forbidden=true;
      return r.continue();
    }
    if(!p.startsWith('/api/'))return r.continue();
    if(req.method()==='POST'&&['/api/account/login','/api/account/logout'].includes(p))return r.continue();
    if(req.method()!=='GET'){forbidden=true;return r.abort()}
    if(/^\/api\/(account\/(currentuser|address)|orders|invoices|authorization|checkout|withdrawals\/content)(\/|$)/i.test(p))return r.continue();
    if(p==='/api/basket')return r.fulfill({json:{id:'synthetic-only',items:[{id:1,productVariantId:7,productName:'Synthetic fixture',quantity:1,price:1,pictureUrl:'/favicon.ico'}]}});
    if(p==='/api/guest/session')return r.fulfill({json:{canStart:false}});
    if(p==='/api/shop/currency')return r.fulfill({json:{currency:'eur'}});
    if(p==='/api/localization/version')return r.fulfill({json:{version:1}});
    if(p==='/api/localization/en')return r.fulfill({json:{version:1,culture:'en',entries}});
    return r.fulfill({json:[]});
  });
  page.on('pageerror',()=>errors++);
  const cy=s=>page.locator('[data-cy="'+s+'"]');
  const click=s=>cy(s).click();
  async function response(route,method,action,link=false){
    const waiting=page.waitForResponse(r=>r.request().method()===method &&r.url()===root+route);
    const [res]=await Promise.all([waiting,action()]);
    lastStatus=res.status();
    const headers=await res.request().allHeaders();
    check(headers['x-guest-request']==='1'&&!res.fromServiceWorker());
    check(headers['x-guest-mode']===(link?'link':'order')&&!!headers.authorization===link);
    if(method!=='GET')check(headers.origin===origin);
    if((route!=='session'&&route!=='challenge')||method==='DELETE')check(!!headers['x-guest-csrf']&&headers.cookie?.includes(key+'='));
    check(res.ok()&&/no-store/i.test(res.headers()['cache-control']||''));
    if(route.endsWith('/pdf')){
      check(res.headers()['content-type']==='application/pdf'&&res.headers()['x-content-type-options']==='nosniff');
      const bytes=await res.body().catch(()=>null);
      if(bytes)check(bytes.slice(0,5).toString()==='%PDF-');
      return true;
    }
    return lastStatus===204?null:await res.json();
  }
  async function get(route,csrf,withBearer=false){return await page.evaluate(async ({route,csrf,withBearer})=>{
    const response=await fetch('/api/guest/orders/'+route,{credentials:'include',cache:'no-store',redirect:'error',
      headers:{'X-Guest-Request':'1','X-Guest-Mode':'order',...(csrf?{'X-Guest-CSRF':csrf}:{}),
        ...(withBearer?{Authorization:'Bearer '+JSON.parse(localStorage.getItem('token') || 'null')}:{})}});
    return response.status;
  },{route,csrf,withBearer})}
  const current=async()=> (await context.cookies(origin)).find(c=>c.name===key);
  async function visit(p='/guest-order'){
    await page.goto(endpoint(p),{waitUntil:'domcontentloaded'});
    if (await page.locator('#cookie-consent').isVisible())await page.locator('#cookie-consent .secondary').click();
  }
  async function credentials(seed,tag) {
    stage='SESSION_'+tag;
    await visit();
    const none=await response('session','GET',()=>click('guest-mode'));
    check(none.scope==='None'&&none.canRead);
    stage='CHALLENGE_'+tag;
    await cy('order-reference').fill(seed.reference);
    await cy('order-email').fill(seed.email);
    const grant=await response('challenge','POST',()=>click('send'));
    const unverified=await current();
    check(grant.scope==='Challenge'&&!grant.orderId&&grant.csrf&&unverified.secure&&unverified.httpOnly&&
      unverified.sameSite==='Strict'&&unverified.domain==='localhost'&&!((await page.evaluate(()=>document.cookie)).includes(key)));
    check([401,403].includes(await get('detail',grant.csrf)));
    stage='PROOF_'+tag;
    await cy('access-proof').fill(await receive());
    const [read,detail]=await Promise.all([response('verify','POST',()=>click('verify')),response('detail','GET',async()=>{})]);
    const cookie=await current();
    check(read.scope==='Read'&&read.orderId>0&&detail.order?.id===read.orderId&&read.csrf!==grant.csrf&&cookie.value!==unverified.value);
    await page.locator('app-guest-order-detail').waitFor();
    check((await get('detail'))===403&&(await get('detail',grant.csrf))===403);
    ok('READ_COOKIE_CSRF_ROTATION_'+tag);
    return {read,detail,cookie};
  }
  return {context,page,response,get,cy,click,current,visit,credentials};
 }
 const a=await client(),b=await client();
 const primary=await a.credentials(first,'PRIMARY'), secondary=await b.credentials(second,'OTHER');
 stage='ISOLATION';
 check(primary.detail.order.id!==secondary.detail.order.id);
 check((await b.get('detail',primary.read.csrf))===403);
 check(primary.detail.invoice?.id && primary.detail.invoicePdfReady);
 const invoice='invoice/'+primary.detail.invoice.id+'/pdf';
 check([401,403,404].includes(await b.get(invoice,secondary.read.csrf)));
 ok('FOREIGN_DOCUMENT_AND_CSRF_DENIED');
 stage='DOWNLOAD';
 await a.response(invoice,'GET',()=>a.click('invoice'));
 ok('PRIVATE_DOCUMENT_DOWNLOAD');
 // Exercise a second read tab before sign-in. Account hydration refreshes
 // the shared token and independently clears existing guest views.
 stage='PEER_GUEST';
 const peer=await a.context.newPage();
 peer.setDefaultTimeout(10500);
 await peer.goto(endpoint('/guest-order'),{waitUntil:'domcontentloaded'});
 await peer.locator('[data-cy=guest-mode]').click();
 await peer.locator('app-guest-order-detail').waitFor();
 stage='ELEVATE';
 const fields=a.page.locator('app-after-sale-order');
 await fields.locator('input[type=number]').first().fill('1');
 await fields.locator('mat-form-field input:not([type=number])').fill('Synthetic request');
 await fields.locator('input[type=checkbox]').check();
 const raised=await a.response('elevation','POST',()=>fields.locator('button[mat-flat-button]').click());
 check(raised.scope==='Read');
 await peer.locator('app-guest-order-detail').waitFor({state:'detached'});
 ok('STALE_TAB_CLEARED_ON_GRANT_ROTATION');
 stage='ACTION';
 await a.cy('access-proof').fill(await receive());
 const [receipt,updated]=await Promise.all([a.response('actions','POST',()=>a.click('verify')),a.response('detail','GET',async()=>{})]);
 check(receipt && updated.order.id===primary.read.orderId && updated.cases.cases.length>primary.detail.cases.cases.length);
 ok('ACTION_CODE_ACCEPTED');
 stage='LOGIN';
 await a.visit('/account/login?returnUrl=/guest-order');
 await a.cy('email').locator('input').fill(account.email);
 await a.cy('password').locator('input').fill(account.password);
 const [login]=await Promise.all([a.page.waitForResponse(r=>r.url()===api+'account/login'),a.click('submit-button')]);
 lastStatus=login.status();check(login.ok());
 await a.page.waitForURL(endpoint('/guest-order'));
 stage='COEXIST';
 const [combined,again]=await Promise.all([a.response('session','GET',()=>a.click('guest-mode')),a.response('detail','GET',async()=>{})]);
 check(again.order.id===primary.read.orderId&&combined.canLink);
 check(await a.get('detail',combined.csrf,true)===403);
 ok('AUTHENTICATED_AND_GUEST_EXPLICIT_MODES');
 stage='LINK_MODE';
 const selected=await a.response('session','GET',()=>a.click('link'),true);
 check(selected.orderId===primary.read.orderId);
 stage='REAUTHENTICATE';
 await a.cy('password').fill(account.password);
 await a.cy('agree').check();
 const bound=await a.response('link/challenge','POST',()=>a.click('reauth'),true);
 const preLink=await a.current();
 stage='LINK';
 await a.cy('access-proof').fill(await receive());
 const linked=await a.response('link','POST',()=>a.click('verify'),true);
 check(linked.linked&&!(await a.current()));
 check(!(await a.page.locator('app-guest-order-detail').count()));
 ok('LINK_REAUTH_PROOF_REVOCATION');
 stage='REPLAY';
 const c=await client();
 await c.context.addCookies([preLink]);
 await c.visit();
 check([401,403].includes(await c.get('detail',bound.csrf)));
 check([401,403].includes(await c.get(invoice,bound.csrf)));
 check(await b.get('detail',secondary.read.csrf)===200);
 ok('LINKED_REPLAY_DENIED_OTHER_UNAFFECTED');
 stage='HISTORY';
 const [history]=await Promise.all([a.page.waitForResponse(r=>new URL(r.url()).pathname.replace(/\/$/,'')==='/api/orders'),
    a.page.locator('app-guest-order a[routerlink="/orders"]').click()]);
 lastStatus=history.status();
 check(history.ok());
 const items=await history.json();
 check((Array.isArray(items)?items:items.data).some(x=>x.id===primary.read.orderId));
 await a.page.locator('app-orders mat-row').first().waitFor();
 ok('REGISTERED_HISTORY_INCLUDES_LINK');
 await peer.goto(endpoint('/orders'),{waitUntil:'domcontentloaded'});
 await peer.locator('app-orders mat-row').first().waitFor();
 stage='REGISTERED_CHECKOUT';
 await a.visit('/checkout');
 await a.page.locator('app-checkout-address').waitFor();
 ok('REGISTERED_CHECKOUT_ENTRY');
 stage='STORAGE';
 const sensitive=[first.reference,second.reference,first.email,second.email,account.password,combined.csrf,preLink.value,...reads];
 for (const page of [a.page,b.page,c.page]) {
   check(await page.evaluate(data=>{
     const persisted=JSON.stringify([localStorage,sessionStorage,document.referrer,location.href]);
     return data.every(part=>!persisted.includes(part))&&!document.getElementById('stripe-js');
   },sensitive));
 }
 ok('CREDENTIAL_AND_REFERENCE_REDACTION');
 stage='END_ACCESS';
 await b.response('session','DELETE',()=>b.click('end-access'));
 check(!(await b.current())&&!(await b.page.locator('app-guest-order-detail').count()));
 await c.context.addCookies([secondary.cookie]);
 check([401,403].includes(await c.get('detail',secondary.read.csrf)));
 ok('GUEST_END_AND_SHARED_DEVICE');
 stage='LOGOUT';
 await a.page.locator('button.ls-header__user').click();
 const [logout]=await Promise.all([a.page.waitForResponse(r=>r.url()===api+'account/logout'),
   a.page.locator('button[mat-menu-item]').filter({hasText:entries['Nav.Logout']}).first().click()]);
 lastStatus=logout.status();check(logout.ok());
 await a.page.waitForFunction(()=>!localStorage.getItem('token'));
 await peer.locator('app-orders mat-row').first().waitFor({state:'detached'});
 ok('ACCOUNT_LOGOUT_AND_HISTORY_TAB_CLEANUP');
 stage='SAFETY';
 check(!forbidden&&errors===0);
 await browser.close();browser=null;
 console.log('COMPLETE',passed,'ASSERTION_GROUPS',guestRequests,'GUEST_HTTP');
 fs.writeFileSync(path.join(marker,'browser-finished.txt'),'done',{flag:'wx'});
}
run().catch(e=>{console.log('FAIL',stage,'PREVIOUS_STATUS',lastStatus,'CLASS',e.name==='TimeoutError'?'TIMEOUT':['ENOENT','ECONNRESET','EPIPE','EACCES'].includes(e.code)?e.code:'CHECK');process.exitCode=1;})
 .finally(async()=>{if(browser)await browser.close()});
