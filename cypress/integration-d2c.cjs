// Opt-in address-book fixture. The test host provides only synthetic accounts and
// payment evidence. Keep all credentials in memory and block every foreign origin.
'use strict';
const os=require('node:os');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),{chromium}=require('playwright-core');
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
let stage='DESCRIPTOR', lastStatus=0, browser, passed=0, addressRequests=0;
function check(value) { if(!value)throw Error('assertion'); }
function ok(tag){passed++;console.log('PASS',tag)}
async function waitFor(file) {for(let n=0;n<360;n++){if(fs.existsSync(file))return; await delay(500)} throw Error('missing');}
async function run(){
 check(process.platform==='win32' && !process.env.DEBUG && !process.env.PWDEBUG);
 const requested=path.resolve(process.env.FIXTURE_ROOT);
 const temporary=fs.realpathSync(os.tmpdir());
 const requestedRelative=path.relative(temporary,requested);
 check(requestedRelative&&!requestedRelative.startsWith('..')&&!path.isAbsolute(requestedRelative));
 await waitFor(path.join(requested,'browser-ready.json'));
 const marker=fs.realpathSync(requested);
 const relative=path.relative(temporary,marker);
 check(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative));
 const file=path.join(marker,'browser-ready.json');
 await waitFor(file);
 check(!fs.existsSync(path.join(marker,'browser-finished.txt'))&&Date.now()-fs.statSync(file).mtimeMs<12*60*1000);
 const f=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
 const {origin,pipe,spki}=f;
 check(/^https:\/\/localhost:\d+$/.test(origin)&&/^[A-Za-z0-9_][A-Za-z0-9_.-]{1,120}$/.test(pipe)&&/^[A-Za-z0-9+/]{43}=$/.test(spki));
 const fixtures=JSON.parse(fs.readFileSync(process.env.KEYS,'utf8').replace(/^\uFEFF/,''));
 const entries=Object.fromEntries(fixtures.filter(x=>x.Culture==='en').map(x=>[x.Key,x.Value]));
 const api=origin+'/api/';
 let forbidden=false, errors=0, awaitingSigned=false, basketDeletes=0;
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
        done=true;socket.destroy();resolve(value);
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
 const { first, second, checkout } = await receive(true);
 stage="SETUP_VALUES";
 check(first.id && second.id && first.id !== second.id && first.email && first.password &&
   second.email && second.password && checkout.orderId && checkout.epoch);

 async function client(identity) {
   const calls = {starts:0, confirmations:0, lookups:0};
   const context = await browser.newContext({serviceWorkers:'block', acceptDownloads:false});
   const page = await context.newPage();
   page.setDefaultTimeout(15000);
   await page.clock.setFixedTime(new Date(checkout.epoch));
   await page.addInitScript(() => {
     localStorage.setItem('ls-lang', JSON.stringify({code:'en',dir:'ltr',source:'user'}));
     localStorage.setItem('basket_id', JSON.stringify('address-book-basket'));
   });
   await context.route('**/*', async route => {
     const request = route.request();
     const url = new URL(request.url());
     if (url.origin !== origin) {
       if (/stripe|paypal/i.test(url.host)) forbidden=true;
       return route.abort();
     }
     const pathname = url.pathname;
     if (/^\/api\/account\/addresses?(\/|$)/.test(pathname)) {
       addressRequests++;
       return route.continue();
     }
     if (!pathname.startsWith('/api/')) return route.continue();
     // This exact basket is synthetic on both reads and cleanup. Never forward a
     // basket write to Redis or allow it before the signed payment exercise.
     if (identity===first && awaitingSigned && request.method()==='DELETE' &&
         pathname==='/api/basket' && url.search==='?id=address-book-basket') {
       basketDeletes++;
       return route.fulfill({status:204});
     }
     if (request.method() === 'POST') {
       if (pathname === '/api/checkout/quoted') calls.starts++;
       else if (/^\/api\/checkout\/[a-f0-9-]{36}\/confirmation$/i.test(pathname)) calls.confirmations++;
       else if (/^\/api\/checkout\/by-request\/[a-f0-9-]{36}$/i.test(pathname)) calls.lookups++;
       else if (!['/api/account/login','/api/account/logout','/api/checkout/shipping-quotes'].includes(pathname)) {
         forbidden=true; return route.abort();
       }
       return route.continue();
     }
     if (request.method() !== 'GET') { forbidden=true; return route.abort(); }
     if (/^\/api\/(account\/currentuser|orders|invoices|authorization|checkout)(\/|$)/i.test(pathname)) return route.continue();
     if (pathname === '/api/basket') return route.fulfill({ json:{id:'address-book-basket',items:[{
       id:checkout.productId,productVariantId:checkout.variantId,productName:'Synthetic fixture',
       quantity:1,price:checkout.unitPrice,pictureUrl:'/favicon.ico'
     }] } });
     if (pathname === '/api/shop/currency') return route.fulfill({json:{currency:'eur'}});
     if (pathname === '/api/localization/version') return route.fulfill({json:{version:1}});
     if (pathname === '/api/localization/en') return route.fulfill({json:{version:1,culture:'en',entries}});
     return route.fulfill({json:[]});
   });
   page.on('pageerror', () => errors++);
   const cy = key => page.locator('[data-cy="'+key+'"]');
   await signIn(page,cy,identity);
   return {page, cy, calls};
 }

 async function signIn(page,cy,identity) {
   stage='ACCOUNT_LOGIN_PAGE';
   await page.goto(origin+'/account/login?returnUrl=/account/addresses',{waitUntil:'domcontentloaded'});
   const consent = page.locator('#cookie-consent');
   if (await consent.isVisible()) await consent.locator('.secondary').click();
   stage='ACCOUNT_LOGIN_FIELDS';
   await cy('email').locator('input').fill(identity.email);
   await cy('password').locator('input').fill(identity.password);
   stage='ACCOUNT_AUTHENTICATION';
   const [login] = await Promise.all([page.waitForResponse(response => response.url() === api+'account/login'),
     cy('submit-button').click()]);
   lastStatus=login.status();
   check(login.ok());
   stage='AUTHENTICATED_ADDRESS_BOOK';
   await cy('add-address').waitFor();
 }

 async function signOut(page) {
   await page.locator('button.ls-header__user').click();
   const [logout]=await Promise.all([page.waitForResponse(r=>r.url()===api+'account/logout'),
     page.locator('button[mat-menu-item]').filter({hasText:entries['Nav.Logout']}).first().click()]);
   lastStatus=logout.status();
   check(logout.ok());
   await page.waitForFunction(()=>!localStorage.getItem('token'));
   await page.locator('[data-cy=email] input').waitFor();
 }

 async function apiCall(page, method, relative, body) {
   return page.evaluate(async ({method,relative,body}) => {
     const token = JSON.parse(localStorage.getItem('token') || 'null');
     const res = await fetch('/api/'+relative, {
       method, cache:'no-store', redirect:'error', referrerPolicy:'no-referrer',
       headers: { Authorization:'Bearer '+token, 'Content-Type':'application/json' },
       body: body === undefined ? undefined : JSON.stringify(body),
     });
     if (!res.ok) return { status:res.status };
     if (res.headers.get('content-type')?.includes('application/pdf')) {
       const digest = await crypto.subtle.digest('SHA-256', await res.arrayBuffer());
       return { status:res.status, digest:Array.from(new Uint8Array(digest)).join('-') };
     }
     const value=res.status===204?null:await res.json();
     if (relative.endsWith('/confirmation')) {
       return {status:res.status,collect:value?.instruction==='Collect'&&!!value?.clientSecret,
         attempt:value?.checkout?.attemptId,cache:res.headers.get('cache-control')};
     }
     return {status:res.status, body:value, cache:res.headers.get('cache-control')};
   },{method,relative,body});
 }

 stage='LOGIN_AND_EMPTY_LIST';
 const owner=await client(first);
 const outsider=await client(second);
 check((await owner.cy('saved-address').count())===0 && (await outsider.cy('saved-address').count())===0);
 ok('TWO_SIGNED_IN_ACCOUNTS');

 stage='HISTORICAL_INVOICE';
 const invoicePath='orders/'+checkout.orderId+'/invoice/pdf';
 const before=await apiCall(owner.page,'GET',invoicePath);
 check(before.status===200 && before.digest);
 ok('ORIGINAL_PDF_AUTHORIZED');

 async function save(label,street,editing) {
   if (editing) await editing.locator('[data-cy=edit-address]').click();
   else await owner.cy('add-address').click();
   await owner.cy('address-label').fill(label);
   const values={firstName:'Synthetic',lastName:'Buyer',street,city:'Berlin',state:'Berlin',zipCode:'10115',countryCode:'DE'};
   for (const [field,value] of Object.entries(values))
     await owner.page.locator('[data-address="'+field+'"]').fill(value);
   const requestMethod=editing?'PUT':'POST';
   const [response]=await Promise.all([owner.page.waitForResponse(r=>r.request().method()===requestMethod &&
     r.url().startsWith(api+'account/addresses')), owner.cy('save-address').click()]);
   lastStatus=response.status();
   check(response.ok());
   await owner.cy('save-address').waitFor({state:'detached'});
   return response.json();
 }

 stage='OWNED_ADDRESS_OPERATIONS';
 const home=await save('Shipping fixture','Synthetic Road 25');
 const bill=await save('Billing fixture','Synthetic Road 28');
 const homeCard=owner.cy('saved-address').filter({hasText:'Shipping fixture'});
 const billCard=owner.cy('saved-address').filter({hasText:'Billing fixture'});
 await homeCard.locator('[data-cy=default-shipping]').click();
 await homeCard.locator('[data-cy=default-shipping][aria-pressed=true]').waitFor();
 await billCard.locator('[data-cy=default-billing]').click();
 await billCard.locator('[data-cy=default-billing][aria-pressed=true]').waitFor();
 const listed=await apiCall(owner.page,'GET','account/addresses');
 check(listed.cache.includes('no-store') && listed.body.filter(row=>row.isDefaultShipping).length===1 &&
    listed.body.filter(row=>row.isDefaultBilling).length===1);
 const shipping=listed.body.find(row=>row.id===home.id), billing=listed.body.find(row=>row.id===bill.id);
 check(shipping.isDefaultShipping && !shipping.isDefaultBilling && billing.isDefaultBilling && !billing.isDefaultShipping);
 ok('MULTIPLE_ADDRESSES_AND_INDEPENDENT_DEFAULTS');

 stage='FOREIGN_ADDRESS';
 const foreign=await apiCall(outsider.page,'GET','account/addresses');
 check(foreign.body.length===0);
 const writes=[
   ['PUT','account/addresses/'+shipping.id,{revision:shipping.revision,address:shipping.address}],
   ['PUT','account/addresses/'+shipping.id+'/defaults',{revision:shipping.revision,shipping:true}],
   ['DELETE','account/addresses/'+shipping.id+'?revision='+shipping.revision],
 ];
 for (const [method,relative,body] of writes)
   check((await apiCall(outsider.page,method,relative,body)).status===404);
 check((await apiCall(outsider.page,'GET',invoicePath)).status===204);
 ok('FOREIGN_ADDRESSES_AND_INVOICE_DENIED');

 stage='CHECKOUT_QUOTE';
 await owner.page.goto(origin+'/checkout');
 await owner.cy('saved-shipping').waitFor();
 await owner.cy('saved-shipping').selectOption(String(home.id));
 await owner.cy('saved-billing').selectOption(String(bill.id));
 check(await owner.page.locator('app-checkout-address app-text-input input').nth(2).inputValue()===shipping.address.street);
 const [offer]=await Promise.all([owner.page.waitForResponse(r=>r.url()===api+'checkout/shipping-quotes'),
   owner.page.locator('app-checkout-address').getByRole('button',{name:entries['Checkout.GoToDelivery']}).click()]);
 lastStatus=offer.status();
 const sent=offer.request().postDataJSON();
 check(offer.ok() && sent.addressSelection.shipping.id === home.id && sent.addressSelection.billing.id === bill.id &&
   sent.billToAddress.street === billing.address.street);
 ok('ACTUAL_CHECKOUT_QUOTE_BINDS_BOTH_SELECTIONS');

 // Browser fetches under the authenticated account exercise the real API
 // after the Angular address step. No hosted card form or provider SDK runs.
 stage='REGISTERED_ACCEPTANCE';
 function reviewed(input,quote) {
   const {shipToAddress,billToAddress,basketId,lines}=input;
   const {requestKey,deliveryMethodId,id,service,ruleVersion,currency,subtotal,shipping,total,financialHash}=quote;
   return {purchase:{shipToAddress,billToAddress,basketId,lines,requestKey,deliveryMethodId},
     quote:{id,service,ruleVersion,currency,subtotal,shipping,total,financialHash}};
 }
 const quote=await offer.json();
 check(quote.requestKey && quote.deliveryMethodId && quote.totalMinor===quote.financial?.grossMinor);
 const originalRequest=reviewed(sent,quote);
 const pending={...sent,basketId:sent.basketId+'-stale'};
 const extra=await apiCall(owner.page,'POST','checkout/shipping-quotes',pending);
 check(extra.status===200&&extra.body.requestKey!==quote.requestKey);
 const accepted=await apiCall(owner.page,'POST','checkout/quoted',originalRequest);
 lastStatus=accepted.status;
 const purchase=accepted.body;
 check(accepted.status===200 && purchase.state==='Ready' && purchase.totalMinor===quote.totalMinor &&
   purchase.financialHash===quote.financialHash && purchase.shippingQuoteId===quote.id &&
   purchase.billToAddress.street===billing.address.street);
 const replay=await apiCall(owner.page,'POST','checkout/quoted',originalRequest);
 check(replay.body?.id===purchase.id&&replay.body.attemptId===purchase.attemptId);
 const checkoutPath='checkout/'+purchase.id;
 check((await apiCall(outsider.page,'GET',checkoutPath)).status===404);

 // Interrupt this purchase before confirmation. The old client wrote a full draft
 // before starting and would still have a null checkoutId after losing the response.
 stage='INTERRUPTED_REGISTERED_START';
 fs.writeFileSync(path.join(marker,'browser-pending.txt'),'done',{flag:'wx'});
 await waitFor(path.join(marker,'browser-pending-checked.txt'));
 const v1='lilishop.checkout.v1:'+first.id, v2='lilishop.checkout.v2:'+first.id;
 const legacy={requestKey:quote.requestKey,checkoutId:null,fingerprint:JSON.stringify({
   shippingQuote:quote,basketId:sent.basketId,deliveryMethodId:quote.deliveryMethodId,
   shipToAddress:sent.shipToAddress,lines:sent.lines,separateBilling:true
 })};
 const privateValues=[first.email,shipping.address.street,billing.address.street,shipping.address.zipCode];
 const lookupPath='checkout/by-request/'+quote.requestKey;
 check(await owner.page.evaluate(({v1,legacy,street})=>{
   localStorage.setItem('d5b-unrelated','keep');
   localStorage.setItem(v1,JSON.stringify(legacy));
   return localStorage.getItem(v1).includes(street);
 },{v1,legacy,street:shipping.address.street}));

 // Return only booleans. Storage snapshots, purchase evidence and credentials
 // must never appear in the runner output, traces or coordination files.
 async function assertMinimized() {
   check(await owner.page.evaluate(({v2,key,id,privateValues})=>{
     const keys=Object.keys(localStorage).filter(k=>k.startsWith('lilishop.checkout.'));
     const value=JSON.parse(localStorage.getItem(v2)||'null');
     const contents=JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]);
     return keys.length===1 && keys[0]===v2 && value?.requestKey===key && value.checkoutId===id &&
       value.quoted===true && Object.keys(value).sort().join(',')==='checkoutId,quoted,requestKey' &&
       !privateValues.some(s=>contents.includes(s)) && localStorage.getItem('d5b-unrelated')==='keep';
   },{v2,key:quote.requestKey,id:purchase.id,privateValues}));
   check(owner.calls.starts===2 && owner.calls.confirmations===0 && !forbidden && errors===0);
 }

 async function resume() {
   const [lookup]=await Promise.all([
     owner.page.waitForResponse(r=>r.request().method()==='POST' && r.url()===api+lookupPath),
     owner.page.goto(origin+'/checkout',{waitUntil:'domcontentloaded'})]);
   lastStatus=lookup.status();
   check(lookup.ok() && lookup.headers()['cache-control']?.includes('no-store'));
   const probe=lookup.request().postDataJSON();
   check(Object.keys(probe).every(k=>k==='basketId'||k==='lines') &&
     !privateValues.some(s=>JSON.stringify(probe).includes(s)));
   const {found,checkout:restored,recovery}=await lookup.json();
   check(found && restored.id===purchase.id && restored.attemptId===purchase.attemptId &&
     restored.state==='Ready' && restored.orderId===purchase.orderId && restored.totalMinor===quote.totalMinor &&
     restored.financialHash===quote.financialHash && restored.billToAddress.street===billing.address.street &&
     recovery.shipToAddress.street===shipping.address.street && recovery.shippingQuote.id===quote.id &&
     recovery.deliveryMethodId===quote.deliveryMethodId);
   await owner.page.waitForFunction(({ship,bill})=>
     document.querySelectorAll('app-checkout-address app-text-input input')[2]?.value===ship &&
     document.querySelector('app-purchase-address fieldset:disabled [data-address=street]')?.value===bill,
     {ship:shipping.address.street,bill:billing.address.street});
   await assertMinimized();
 }
 stage='ANGULAR_LEGACY_RECOVERY';
 await resume();
 ok('LOST_RESPONSE_MIGRATION_AND_OWNER_RECOVERY');

 stage='REGISTERED_LOGOUT_SCRUB';
 // Emulate another older tab writing the same draft after startup.
 await owner.page.evaluate(({v1,legacy})=>localStorage.setItem(v1,JSON.stringify(legacy)),{v1,legacy});
 await signOut(owner.page);
 await assertMinimized();
 ok('SHARED_DEVICE_LOGOUT_KEEPS_ONLY_OPAQUE_CHECKOUT_CORRELATION');

 stage='DIFFERENT_CUSTOMER_SAME_DEVICE';
 const priorLookups=owner.calls.lookups;
 await signIn(owner.page,owner.cy,second);
 await owner.page.goto(origin+'/checkout',{waitUntil:'domcontentloaded'});
 await owner.page.locator('app-checkout-address').waitFor();
 check(await owner.page.evaluate(values=>{
   const view=document.querySelector('app-checkout-address').closest('mat-stepper');
   const fields=[...view.querySelectorAll('input,textarea,select')].map(e=>e.value);
   return !values.some(s=>view.textContent.includes(s)||fields.some(v=>v.includes(s)));
 },privateValues));
 check(owner.calls.lookups===priorLookups);
 const denied=await apiCall(owner.page,'POST',lookupPath,{basketId:sent.basketId,lines:sent.lines});
 check(denied.status===200 && denied.body.found===false && !denied.body.checkout && !denied.body.recovery &&
   denied.cache.includes('no-store') && (await apiCall(owner.page,'GET',checkoutPath)).status===404);
 await assertMinimized();
 await signOut(owner.page);
 await assertMinimized();
 ok('ACCOUNT_SWITCH_HIDES_ORIGINAL_DRAFT_AND_DENIES_LOOKUP');

 stage='ORIGINAL_CUSTOMER_REAUTHENTICATED';
 await signIn(owner.page,owner.cy,first);
 stage='ANGULAR_OPAQUE_RECOVERY';
 await resume();
 ok('SAME_ACCOUNT_REAUTHENTICATION_RESTORES_ORIGINAL_PAYMENT_AND_ADDRESSES');
 const grant=await apiCall(owner.page,'POST',checkoutPath+'/confirmation',{});
 check(grant.collect&&grant.attempt===purchase.attemptId&&grant.cache.includes('no-store'));
 check((await apiCall(owner.page,'GET',checkoutPath)).body.state==='Ready');
 ok('ORIGINAL_REGISTERED_ATTEMPT_AND_CONFIRMATION_PERMISSION');
 stage='REGISTERED_PAYMENT';
 awaitingSigned=true;
 fs.writeFileSync(path.join(marker,'browser-confirmed.txt'),'done',{flag:'wx'});
 await waitFor(path.join(marker,'browser-verified.txt'));
 await owner.page.locator('app-checkout-success').waitFor();
 await owner.page.waitForFunction(key=>localStorage.getItem(key)===null,v2);
 check(basketDeletes<=1 && owner.calls.starts===2 && owner.calls.confirmations===1);
 awaitingSigned=false;
 const verified=await apiCall(owner.page,'GET',checkoutPath);
 check(verified.body?.state==='PaymentVerified'&&verified.body.attemptId===purchase.attemptId);
 const currentInvoice='orders/'+purchase.orderId+'/invoice';
 const current=await apiCall(owner.page,'GET',currentInvoice);
 check(current.body?.billingStreet===billing.address.street&&current.body?.orderId===purchase.orderId);
 const currentPdf=await apiCall(owner.page,'GET',currentInvoice+'/pdf');
 check(currentPdf.digest&&currentPdf.digest!==before.digest);
 check((await apiCall(outsider.page,'GET',currentInvoice+'/pdf')).status===204);
 const [history]=await Promise.all([owner.page.waitForResponse(r=>new URL(r.url()).pathname.replace(/\/$/,'')==='/api/orders'),
   owner.page.goto(origin+'/orders',{waitUntil:'domcontentloaded'})]);
 const rows=await history.json();
 check((Array.isArray(rows)?rows:rows.data).some(item=>item.id===purchase.orderId));
 await owner.page.locator('app-orders mat-row').first().waitFor();
 ok('SIGNED_PAYMENT_FULFILLMENT_HISTORY_AND_PRIVATE_INVOICE');

 stage='EDIT_DELETE_DOCUMENT';
 await owner.page.goto(origin+'/account/addresses');
 await homeCard.waitFor();
 const edited=await save('Shipping fixture','Changed Road 30',homeCard);
 check(edited.id===shipping.id && edited.revision>shipping.revision);
 await billCard.locator('[data-cy=delete-address]').click();
 await billCard.locator('[data-cy=confirm-delete-address]').click();
 await billCard.waitFor({state:'detached'});
 const after=await apiCall(owner.page,'GET',invoicePath);
 check(after.digest===before.digest && !forbidden && errors===0);
 const stale=await apiCall(owner.page,'POST','checkout/quoted',reviewed(pending,extra.body));
 check(stale.status===409);
 const frozen=await apiCall(owner.page,'GET',currentInvoice+'/pdf');
 check(currentPdf.digest===frozen.digest);
 const acceptedAgain=await apiCall(owner.page,'POST','checkout/quoted',originalRequest);
 check(acceptedAgain.body?.id===purchase.id&&acceptedAgain.body.attemptId===purchase.attemptId&&
   acceptedAgain.body.state==='PaymentVerified'&&acceptedAgain.body.billToAddress.street===billing.address.street);
 check(!forbidden&&errors===0);
 ok('REJECT_STALE_ADDRESS_KEEP_ACCEPTED_QUOTE_AND_ARCHIVE');
 ok('EDIT_DELETE_KEEP_HISTORICAL_PDF');
 await browser.close();
 browser=null;
 console.log('COMPLETE',passed,'ASSERTION_GROUPS',addressRequests,'ADDRESS_HTTP');
 fs.writeFileSync(path.join(marker,'browser-finished.txt'),'done',{flag:'wx'});
}
run().catch(error=>{
  console.log('FAIL',stage,'PREVIOUS_STATUS',lastStatus,'CLASS',error.name==='TimeoutError'?'TIMEOUT':'CHECK');
  process.exitCode=1;
}).finally(async()=>{if(browser)await browser.close()});
