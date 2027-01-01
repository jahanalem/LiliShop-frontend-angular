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
 const {second,account,productId,productVariantId,epoch}=await receive(true);
 stage="SETUP_VALUES";
 check(second.reference && second.email && account.email.endsWith('.test') && account.password);
 check([productId,productVariantId,epoch].every(value=>Number.isSafeInteger(value)&&value>0));
 let starts=0,confirms=0;
 const eligibility='/api/products/'+productId+'/review-eligibility';
 const endpoint=(p)=>origin+p;
 async function client(checkout=false){
  const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,viewport:{width:1280,height:940}});
  const page=await context.newPage();
  page.setDefaultTimeout(checkout?30000:10500);
  await page.addInitScript(()=>{
    localStorage.setItem('ls-lang',JSON.stringify({code:'en',dir:'ltr',source:'user'}));
    localStorage.setItem('basket_id',JSON.stringify('synthetic-only'));
  });
  await context.route('**/*',async r=>{
    const req=r.request(),url=new URL(req.url()),p=url.pathname;
    if(url.origin!==origin) {if(/stripe|paypal/i.test(url.host))forbidden=true;return r.abort();}
    if(p.startsWith('/api/guest/orders/') || checkout && p.startsWith('/api/guest/')){
      guestRequests++;
      if(req.method()==='POST'&&p==='/api/guest/checkout')starts++;
      if(p==='/api/guest/checkout/confirmation')confirms++;
      if(url.search)forbidden=true;
      return r.continue();
    }
    if(!p.startsWith('/api/'))return r.continue();
    if(req.method()==='POST'&&['/api/account/login','/api/account/logout'].includes(p))return r.continue();
    if(req.method()!=='GET'){forbidden=true;return r.abort()}
    if(/^\/api\/(account\/(currentuser|address)|orders|invoices|authorization|checkout|withdrawals\/content)(\/|$)/i.test(p))return r.continue();
    if(p===eligibility)return r.continue();
    if(p==='/api/basket')return r.fulfill({json:{id:'synthetic-only',items:[{id:productId,productVariantId,productName:'Synthetic fixture',quantity:2,price:30,pictureUrl:'/favicon.ico'}]}});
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
 async function purchase() {
  const guestCookie='__Host-LiliShopGuest';
  const guestApi=api+'guest/';
  const buyer=await client(true);
  const {page,context,cy}=buyer;
  await page.clock.setFixedTime(new Date(epoch));
  const form=page.locator('app-guest-checkout');
  const current=async ()=>(await context.cookies(origin)).find(c=>c.name===guestCookie);
  async function response(route,method,startAction) {
    const [res]=await Promise.all([page.waitForResponse(r=>r.request().method()===method && r.url()===guestApi+route),
      startAction()]);
    lastStatus=res.status();
    const headers=await res.request().allHeaders();
    check(headers['x-guest-request']==='1'&&!headers.authorization&&!res.fromServiceWorker());
    if(method!=='GET')check(headers.origin===origin);
    if(route!=='session'||method==='DELETE')check(!!headers['x-guest-csrf']&&headers.cookie?.includes(guestCookie+'='));
    check(lastStatus===200&&/no-store/i.test(res.headers()['cache-control']||''));
    return res.json();
  }
  async function read(client,route,csrf){
    return client.page.evaluate(async({route,csrf})=>{
      const r=await fetch('/api/guest/'+route,{credentials:'include',cache:'no-store',redirect:'error',
        headers:{'X-Guest-Request':'1',...(csrf?{'X-Guest-CSRF':csrf}:{})}});
      return {status:r.status,body:await r.json().catch(()=>({}))};
    },{route,csrf});
  }
  const advance=()=>form.locator('[matStepperNext]:visible').last().click();
  stage='GUEST_START';
  await buyer.visit('/basket');
  await page.locator('button[routerlink="/guest-checkout"]:visible').first().click();
  const before=await response('session','POST',()=>form.locator('button[mat-flat-button]').click());
  await cy('copy').waitFor();
  const old=await current();
  check(old?.secure&&old.httpOnly&&old.sameSite==='Strict'&&old.path==='/'&&old.domain==='localhost');
  check(before.csrf&&!before.verified&&!before.accepted&&!(await page.evaluate(()=>document.cookie)).includes(guestCookie));
  check((await read(buyer,'basket')).status===403);
  const cart=await response('basket','PUT',()=>buyer.click('copy'));
  check(cart.version>0&&cart.lines.length===1&&cart.lines[0].productVariantId===productVariantId&&cart.lines[0].quantity===2);
  ok('GUEST_COOKIE_CSRF_PROTECTED_BASKET');
  stage='GUEST_CONTACT';
  await advance();
  await form.locator('input[type=email]').fill(account.email);
  const pending=await response('contact','POST',()=>form.locator('fieldset button[mat-stroked-button]:visible').click());
  check(pending.challenged&&pending.csrf!==before.csrf);
  const proof=await receive();
  await form.locator('input[type=password]').fill(proof);
  const verified=await response('verify','POST',()=>form.locator('fieldset button[mat-flat-button]:visible').click());
  const rotated=await current();
  check(verified.verified&&verified.csrf!==pending.csrf&&verified.email===account.email&&rotated.value!==old.value);
  check((await read(buyer,'basket',pending.csrf)).status===403);
  const stranger=await client(true);
  await stranger.context.addCookies([old]);
  await stranger.visit('/basket');
  check([401,403].includes((await read(stranger,'basket',pending.csrf)).status));
  ok('GUEST_CONTACT_ROTATION_REJECTED_OLD_COOKIE');
  stage='GUEST_QUOTE';
  await advance();
  await page.locator('app-purchase-address input[type=checkbox]').uncheck();
  const address={firstName:'Test',lastName:'Guest',street:'Example 12',city:'Ort',state:'Sachsen',zipCode:'01234',countryCode:'DE'};
  for(const [index,fields] of [address,{...address,street:'Separate 34'}].entries())
    for(const [name,value] of Object.entries(fields))
      await page.locator('app-purchase-address').nth(index).locator('[data-address='+name+']').fill(value);
  const quote=await response('shipping-quotes','POST',()=>buyer.click('quote'));
  stage='GUEST_QUOTE_TERMS';
  check(quote.financialHash&&quote.totalMinor>0&&quote.currency==='eur'&&quote.totalMinor===quote.financial.grossMinor);
  stage='GUEST_REVIEW';
  await advance();
  await page.locator('app-address-review').getByText(/Separate 34/).waitFor();
  check(!(await cy('accept').isEnabled())&&starts===0&&confirms===0);
  stage='GUEST_CONSENT_FOCUS';
  await cy('consent').focus();
  check(await cy('consent').evaluate(input=>input.labels?.length>0 && document.activeElement===input));
  stage='GUEST_CONSENT_CHECK';
  await page.keyboard.press('Space');
  await page.locator('[data-cy=consent]:checked').waitFor();
  await page.locator('[data-cy=accept]:enabled').waitFor();
  stage='GUEST_CONSENT_TAB';
  await page.keyboard.press('Tab');
  check(await cy('accept').evaluate(el=>document.activeElement===el&&el.textContent.trim().length>0));
  ok('BINDING_TOTAL_SEPARATE_BILLING_KEYBOARD_CONSENT');
  stage='GUEST_CHECKOUT';
  const [start,confirmation]=await Promise.all([response('checkout','POST',()=>page.keyboard.press('Enter')),
    response('checkout/confirmation','POST',async()=>{})]);
  check(starts===1&&confirms===1&&start.id===confirmation.id&&start.attemptId===confirmation.attemptId&&
    start.totalMinor===quote.totalMinor&&start.shippingQuoteId===quote.id&&start.financialHash===quote.financialHash&&
    start.billToAddress?.street==='Separate 34'&&start.recoveryReference);
  const paid=page.getByText(entries['Checkout.Guest.Paid'],{exact:true});
  await paid.waitFor({timeout:26000});
  const purchase=(await read(buyer,'checkout',verified.csrf)).body.checkout;
  check(purchase?.state==='PaymentVerified'&&purchase.id===start.id&&purchase.recoveryReference===start.recoveryReference);
  check([401,403].includes((await read(stranger,'checkout',verified.csrf)).status));
  ok('GUEST_ORIGINAL_ATTEMPT_PAID_CROSS_OWNER_DENIED');
  stage='GUEST_RELOAD';
  await page.reload({waitUntil:'domcontentloaded'});
  await paid.waitFor();
  check(starts===1&&confirms===1&&await form.locator('p bdi').first().textContent()===purchase.recoveryReference);
  check(await page.evaluate(data=>{
    const persisted=JSON.stringify([localStorage,sessionStorage,document.referrer,location.href]);
    return data.every(part=>!persisted.includes(part))&&!document.getElementById('stripe-js');
  },[proof,account.email,old.value,rotated.value,verified.csrf,purchase.recoveryReference,'Separate 34']));
  await response('session','DELETE',()=>page.getByRole('button',{name:entries['Checkout.Guest.End'],exact:true}).click());
  check(!(await current()));
  await stranger.context.addCookies([rotated]);
  check([401,403].includes((await read(stranger,'checkout',verified.csrf)).status));
  await Promise.all([context.close(),stranger.context.close()]);
  ok('GUEST_RELOAD_PRIVATE_STORAGE_AND_REVOCATION');
  return {reference:purchase.recoveryReference,email:account.email,orderId:purchase.orderId};
 }
 const first=await purchase();
 const a=await client(),b=await client();
 const primary=await a.credentials(first,'PRIMARY'), secondary=await b.credentials(second,'OTHER');
 stage='ISOLATION';
 check(primary.detail.order.id===first.orderId&&primary.detail.order.id!==secondary.detail.order.id);
 check((await b.get('detail',primary.read.csrf))===403);
 check(primary.detail.invoice?.id && primary.detail.invoicePdfReady);
 const invoice='invoice/'+primary.detail.invoice.id+'/pdf';
 check([401,403,404].includes(await b.get(invoice,secondary.read.csrf)));
 ok('FOREIGN_DOCUMENT_AND_CSRF_DENIED');
 stage='DOWNLOAD';
 await a.response(invoice,'GET',()=>a.click('invoice'));
 ok('PRIVATE_DOCUMENT_DOWNLOAD');
 stage='CORRECTION';
 const credit=secondary.detail.corrections[0];
 check(credit?.pdfState==='Archived' && secondary.detail.refunds[0]?.state==='Approved' &&
    secondary.detail.refunds[0].amountMinor===1);
 const correction='correction/'+credit.id+'/pdf';
 check([401,403,404].includes(await a.get(correction,primary.read.csrf)));
 await b.response(correction,'GET',()=>b.page.locator('app-correction-card button').click());
 ok('CROSS_OWNER_CORRECTION_DENIED_APPROVED_NOT_SETTLED');
 stage='PARCEL';
 check(primary.detail.workflow.lines[0]?.delivered===1&&primary.detail.order.shippingStatus==='PartiallyDispatched');
 check(primary.detail.invoice.billingStreet==='Separate 34'&&primary.detail.order.shipToAddress.street==='Example 12');
 await a.page.locator('.parcel-delivery').waitFor();
 check(!JSON.stringify(primary.detail).includes('private-delivery-canary'));
 ok('PARTIAL_DISPATCH_VERIFIED_DELIVERY_AND_FROZEN_BILLING');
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
 stage='RETURN_REVIEW';
 const line=updated.returns.balances.find(item=>item.available===1);
 check(line && updated.workflow.lines.some(item=>item.line.orderItemId===line.orderItemId&&item.delivered===1));
 const declaration=a.page.locator('app-guest-order-detail app-declaration');
 const field=id=>declaration.locator('[data-cy="'+id+'"]');
 await field('kind').selectOption('Withdrawal');
 await field('name').fill('Test Guest');
 await field('email').fill(first.email);
 await field('full').uncheck();
 await declaration.locator('input[type=number]:enabled').fill('1');
 await field('statement').fill('Synthetic withdrawal of the delivered unit.');
 await field('review').click();
 stage='RETURN_ELEVATION';
 const [elevated,authorization]=await Promise.all([
   a.page.waitForRequest(r=>r.method()==='POST'&&r.url()===root+'elevation'),
   a.response('elevation','POST',()=>field('confirm').click())
 ]);
 const request=elevated.postDataJSON();
 const units=request.declaration?.items;
 check(authorization.scope==='Read'&&request.orderId===primary.read.orderId&&request.purpose==='Return'&&
   request.expectedOrderRevision===updated.cases.orderRevision&&units?.length===1&&units[0].quantity===1&&
   units[0].shipmentId===line.shipmentId&&units[0].orderItemId===line.orderItemId);
 stage='RETURN_PROOF';
 await a.cy('access-proof').fill(await receive());
 const [ack,returned]=await Promise.all([
   a.response('actions','POST',()=>a.click('verify')),a.response('detail','GET',async()=>{})
 ]);
 check(ack?.reference&&returned.order.id===primary.read.orderId&&
   returned.returns.cases.length===updated.returns.cases.length+1&&
   returned.returns.cases.some(item=>item.reference===ack.reference&&item.kind==='Withdrawal'));
 ok('DELIVERED_UNIT_WITHDRAWAL_WITH_SEPARATE_PROOF');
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
 async function mayReview(){
   return a.page.evaluate(async route=>{
     const r=await fetch(route,{cache:'no-store',redirect:'error',
       headers:{Authorization:'Bearer '+JSON.parse(localStorage.getItem('token') || 'null')}});
     if(!r.ok||!r.headers.get('cache-control')?.includes('no-store'))return null;
     return (await r.json()).canWrite;
   },eligibility);
 }
 check(await mayReview()===false);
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
 stage='ELIGIBILITY';
 check(await mayReview()===true);
 ok('DELIVERED_PRODUCT_REVIEW_ONLY_AFTER_LINK');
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
