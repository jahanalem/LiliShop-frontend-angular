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
 check(first.email && first.password && second.email && second.password && checkout.orderId && checkout.epoch);

 async function client(identity) {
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
     if (request.method() === 'POST' && (['/api/account/login','/api/account/logout','/api/checkout/shipping-quotes',
         '/api/checkout/quoted'].includes(pathname) || /^\/api\/checkout\/[a-f0-9-]{36}\/confirmation$/i.test(pathname)))
       return route.continue();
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
   return {page, cy};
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
 const grant=await apiCall(owner.page,'POST',checkoutPath+'/confirmation',{});
 check(grant.collect&&grant.attempt===purchase.attemptId&&grant.cache.includes('no-store'));
 check((await apiCall(owner.page,'GET',checkoutPath)).body.state==='Ready');
 ok('ORIGINAL_REGISTERED_ATTEMPT_AND_CONFIRMATION_PERMISSION');
 stage='REGISTERED_PAYMENT';
 fs.writeFileSync(path.join(marker,'browser-confirmed.txt'),'done',{flag:'wx'});
 await waitFor(path.join(marker,'browser-verified.txt'));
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
