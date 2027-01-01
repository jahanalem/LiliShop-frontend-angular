import { HANDLE_ERROR_LOCALLY } from 'src/app/core/interceptors/local-error-handling';
import { Component } from '@angular/core';
import { By } from '@angular/platform-browser';
import { TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router, RouterOutlet } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject, of } from 'rxjs';
import { AccountService } from 'src/app/core/services/account.service';
import { AuthorizationService } from 'src/app/core/services/authorization.service';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { PolicyNames } from 'src/app/shared/models/policy';
import { ADMIN_ROUTES } from '../admin.routes';
import { OperationsListComponent } from './operations-list.component';

@Component({standalone:true,imports:[RouterOutlet],template:'<router-outlet />'}) class Shell {}
@Component({standalone:true,template:'Home'}) class Home {}

describe('Admin operations actual lazy routes and read contracts',()=>{
  let http:HttpTestingController;
  const now='2026-10-27T10:00:00Z';
  const id='22222222-2222-4222-8222-222222222222';
  const page={page:1,pageSize:25,count:0,asOf:now,data:[]};
  const row={id,orderId:null,attemptId:null,amountMinor:null,currency:null,verifiedAt:null,liveMode:null,createdAt:now,expiresAt:now,state:'Preparing',reason:null};
  function configure(role:string|null='SuperAdmin'){
    TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting(),
      provideRouter([{...ADMIN_ROUTES[0],path:'admin',component:Shell},{path:'account/login',component:Home},{path:'',pathMatch:'full',component:Home}]),
      {provide:AccountService,useValue:{currentUser$:new BehaviorSubject(role?{id:42,role}:null)}},
      {provide:AuthorizationService,useValue:{getPolicy:(p:string)=>of(p===PolicyNames.RequireSuperAdminRole?['SuperAdmin']:['Administrator','SuperAdmin'])}},
      {provide:TranslationService,useValue:{translate:(key:string)=>key}}
    ]});http=TestBed.inject(HttpTestingController);
  }
  function summary(){http.expectOne(r=>r.url.endsWith('/operations/summary')).flush({asOf:now,processingBacklog:0,inboxBacklog:0,checkoutReviews:0,mailUnknown:0});}
  afterEach(()=>{http?.verify();localStorage.clear();});

  it.each([null,'Customer','Administrator'])('blocks every operations route for %s',async role=>{
    configure(role);const h=await RouterTestingHarness.create();
    for(const path of ['reviews','workflow','cases','returns','warehouse','checkouts','inbox','mail','controls','audit','orders/1','dispatch','finance','corrections','refunds']){
      await h.navigateByUrl('/admin/operations/'+path);
      expect(TestBed.inject(Router).url).not.toContain('/admin/operations');
    }
    http.expectNone(r=>r.url.includes('/operations/'));
  });
  it('cancels the old selection and keeps paused zero distinct from a failed read',async()=>{
    configure();
    const h=await RouterTestingHarness.create('/admin/operations/workflow?filter=Held&page=1&order=12');
    const req=()=>http.expectOne(r=>r.url.endsWith('/operations/workflow'));
    const held=req();
    expect(held.request.params.get('order')).toBe('12');
    expect(held.request.params.get('page')).toBe('1');
    await h.navigateByUrl('/admin/operations/workflow?filter=Pdf');
    expect(held.cancelled).toBe(true);
    req().flush({filter:'Pdf',rows:[],page:0,total:0,enabled:false,asOf:now});
    h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('Processing is paused');
    expect(h.routeNativeElement?.querySelector('h2')?.textContent).toContain('0');
    await h.navigateByUrl('/admin/operations/workflow?filter=Delivery');
    req().flush({}, {status:503,statusText:'Unavailable'});
    h.detectChanges();
    expect(h.routeNativeElement?.querySelector('[role=alert]')).toBeTruthy();
    expect(h.routeNativeElement?.querySelector('h2')).toBeNull();
  });

  it.each([['Pdf','Rendering','Creating PDF'],['Delivery','Sending','Sending'],
    ['Delivery','UnknownDelivery','Delivery uncertain']])('localizes active %s work in %s',async(filter,state,label)=>{
    configure();
    const h=await RouterTestingHarness.create('/admin/operations/workflow?filter='+filter);
    http.expectOne(r=>r.url.endsWith('/operations/workflow')).flush({filter,total:1,asOf:now,page:0,
      rows:[{area:'corrections',orderId:12,quantity:null,recordedAt:now,state}]});
    h.detectChanges();
    expect(h.routeNativeElement?.querySelector('[data-cy=work-item]')?.textContent).toContain(label);
  });

  it('does not silently widen a malformed scope to all orders',async()=>{
    configure();
    const h=await RouterTestingHarness.create('/admin/operations/workflow?order=-1');
    expect(h.routeNativeElement?.querySelector('[role=alert]')).toBeTruthy();
    http.expectNone(r=>r.url.includes('/operations/workflow'));
  });

  it('rejects invalid specialist links before loading unrelated cases or broadening an order to every order',async()=>{
    configure();
    const h=await RouterTestingHarness.create();
    for (const link of ['refunds?order=bad','warehouse?case='+id+'&order=0','cases?case=',
      'finance?order=12&order=13','corrections?page=-2','returns?case='+id+'&order=NaN']) {
      await h.navigateByUrl('/admin/operations/'+link);
      h.detectChanges();
      expect(h.routeNativeElement?.querySelector('[role=alert]')).toBeTruthy();
    }
    http.expectNone(r=>r.url.includes('/operations/'));
  });

  it('withholds old results during an order edit and rejects a different order in the scoped page',async()=>{
    configure();
    const h=await RouterTestingHarness.create('/admin/operations/workflow?order=12');
    const req=()=>http.expectOne(r=>r.url.endsWith('/operations/workflow'));
    const result={filter:'Overdue',page:0,total:1,asOf:now,
      rows:[{area:'returns',orderId:12,caseId:id,state:'Submitted',recordedAt:now,quantity:null}]};
    req().flush(result);
    h.detectChanges();
    expect(h.routeNativeElement?.querySelector('[data-cy=open-work]')?.getAttribute('aria-label')).toContain(id);
    const input=h.routeNativeElement!.querySelector<HTMLInputElement>('input[name=order]')!;
    input.value='13';
    input.dispatchEvent(new Event('input'));
    h.detectChanges();
    expect(h.routeNativeElement?.querySelector('[data-cy=open-work]')).toBeNull();
    await h.navigateByUrl('/admin/operations/workflow?order=13');
    req().flush(result);
    h.detectChanges();
    expect(h.routeNativeElement?.querySelector('[role=alert]')).toBeTruthy();
    expect(h.routeNativeElement?.textContent).not.toContain(id);
  });

  it.each(['finance','warehouse','corrections','returns'])('does not present unavailable %s work as empty or paused',async area=>{
    configure();
    const h=await RouterTestingHarness.create('/admin/operations/'+area);
    if (area==='returns') http.expectOne(r=>r.url.includes('/withdrawals/content/')).flush({enabled:false});
    if (area==='warehouse') http.expectOne(r=>r.url.endsWith('/warehouse/exceptions')).flush([]);
    http.expectOne(r=>r.url.endsWith('/operations/'+area)).flush({},{status:503,statusText:'Unavailable'});
    h.detectChanges();
    expect(h.routeNativeElement?.querySelector('[role=alert]')).toBeTruthy();
    expect(h.routeNativeElement?.textContent).not.toMatch(/No records yet|No matching records|No matching cases|Warehouse commands paused/);
    if (area==='warehouse') expect(h.routeNativeElement?.querySelector('details')).toBeNull();
  });

  it('reports an empty HTTP body as unavailable instead of waiting indefinitely',async()=>{
    configure();
    const h=await RouterTestingHarness.create('/admin/operations/workflow');
    http.expectOne(r=>r.url.endsWith('/operations/workflow')).flush(null,{status:204,statusText:'No content'});
    h.detectChanges();
    expect(h.routeNativeElement?.querySelector('[role=alert]')).toBeTruthy();
    expect(h.routeNativeElement?.querySelector('h2')).toBeNull();
  });

  it('discards an admin order response for a different route and never requests its children',async()=>{
    configure();
    const h=await RouterTestingHarness.create('/admin/operations/orders/12');
    http.expectOne(r=>r.url.endsWith('/orders/12')).flush({id:13,flowVersion:1,checkoutId:id,attemptId:id,lines:[]});
    h.detectChanges();
    expect(h.routeNativeElement?.querySelector('[role=alert]')).toBeTruthy();
    http.expectNone(r=>r.url.includes('/orders/13'));
  });

  it('rejects a case link when the order review does not include that case',async()=>{
    configure();
    const h=await RouterTestingHarness.create('/admin/operations/finance?order=12&case='+id);
    http.expectOne(r=>r.url.endsWith('/finance/12/review')).flush({view:{orderId:12,cases:[],sources:[],history:[]}});
    h.detectChanges();
    expect(h.routeNativeElement?.querySelector('[role=alert]')).toBeTruthy();
    expect(h.routeNativeElement?.querySelector('select')).toBeNull();
  });

  describe('dispatch queue', () => {
    const path = '/admin/operations/dispatch';

    function dispatch() {
      const match = http.expectOne(r => r.url.endsWith('/operations/dispatch'));
      expect(match.request.method).toBe('GET');
      expect(match.request.context.get(HANDLE_ERROR_LOCALLY)).toBe(true);
      return match;
    }

    it('shows the saved eligibility, parcel balances and a contextual order link', async () => {
      configure();
      const h = await RouterTestingHarness.create(path + '?state=PartiallyAllocated&after=18');
      expect(h.routeNativeElement?.textContent).toContain('Loading');
      const request = dispatch();
      expect(request.request.params.get('state')).toBe('PartiallyAllocated');
      expect(request.request.params.get('after')).toBe('18');
      request.flush({ data: [{ orderId: 12, state: 'PartiallyAllocated', checkoutState: 'PaymentVerified',
        fulfillmentState: 'Complete', blockReason: null, countryCode: 'DE', service: 'standard',
        shipping: { status: 'NotDispatched', dispatchedUnits: 0, purchasedUnits: 5, awaitingHandover: true, issueReported: false },
        purchased: 5, fulfilled: 5, allocated: 2, available: 3, draftCount: 1, packedCount: 1 }], nextAfter: 12 });
      h.detectChanges();
      const cells = Array.from(h.routeNativeElement!.querySelectorAll('tbody td')).map(cell => cell.textContent?.trim());
      expect(cells.slice(-6)).toEqual(['5', '5', '2', '3', '1', '1']);
      expect(cells[1]).toContain('Partially allocated');
      expect(cells[2]).toContain('Not dispatched');
      expect(cells[2]).toContain('Awaiting handover');
      expect(cells[4]).toContain('standard');
      const orderLink = h.routeNativeElement!.querySelector<HTMLAnchorElement>('tbody a')!;
      expect(orderLink.hash).toBe('#order-parcels');
      expect(orderLink.search).toContain('returnTo=dispatch');
      await h.navigateByUrl(orderLink.getAttribute('href')!);
      http.expectOne(r => r.url.endsWith('/orders/12')).flush({
        id: 12, orderDate: now, status: 'PaymentReceived', flowVersion: 1, lines: [],
        money: { currency: 'eur', complete: true, subtotal: 60, shipping: 5, total: 65, snapshotState: 'Captured' },
      });
      h.detectChanges();
      http.expectOne(r => r.url.endsWith('/orders/12/shipments')).flush({
        orderId: 12, revision: 1, lines: [], parcels: [], history: [],
      });
      h.detectChanges();
      expect(h.routeNativeElement?.querySelector('#order-parcels app-order-parcels')).toBeTruthy();
      const back = Array.from(h.routeNativeElement!.querySelectorAll<HTMLAnchorElement>('a'))
        .find(a => a.pathname === path && a.search.includes('after=18'));
      expect(back?.getAttribute('href')).toContain(path + '?');
      expect(back?.search).toContain('state=PartiallyAllocated');
      expect(back?.search).toContain('after=18');
    });

    it('filters for actionable handovers and displays dispatch separately from allocation', async () => {
      configure();
      const h = await RouterTestingHarness.create(path);
      dispatch().flush({ data: [], nextAfter: null });
      h.detectChanges();
      const status = await TestbedHarnessEnvironment.loader(h.fixture).getHarness(MatSelectHarness);
      await status.clickOptions({ text: 'Awaiting handover' });
      await h.fixture.whenStable();
      const filtered = dispatch();
      expect(filtered.request.params.get('state')).toBe('AwaitingHandover');
      filtered.flush({ data: [{ orderId: 12, state: 'FullyAllocated', purchased: 5, fulfilled: 5,
        allocated: 5, available: 0, draftCount: 0, packedCount: 1,
        shipping: { status: 'PartiallyDispatched', dispatchedUnits: 2, purchasedUnits: 5,
          awaitingHandover: true, issueReported: true } }], nextAfter: null });
      h.detectChanges();
      const row = h.routeNativeElement!.querySelector('tbody')!.textContent;
      expect(row).toContain('Fully allocated');
      expect(row).toContain('Partially dispatched');
      expect(row).toContain('2 / 5');
      expect(row).toContain('Dispatch issue reported');
    });

    it('continues past a sparse page and can return to the first page', async () => {
      configure();
      const h = await RouterTestingHarness.create(path + '?after=18');
      dispatch().flush({ data: [], nextAfter: 15 });
      h.detectChanges();
      expect(h.routeNativeElement?.textContent).toContain('No matching orders in this group');
      const buttons = Array.from(h.routeNativeElement!.querySelectorAll('button'));
      buttons.find(b => b.textContent?.trim() === 'Next page')!.click();
      await h.fixture.whenStable();
      const next = dispatch();
      expect(next.request.params.get('after')).toBe('15');
      next.flush({ data: [], nextAfter: null });
      h.detectChanges();
      Array.from(h.routeNativeElement!.querySelectorAll('button')).find(b => b.textContent?.trim() === 'First page')!.click();
      await h.fixture.whenStable();
      const first = dispatch();
      expect(first.request.params.has('after')).toBe(false);
      first.flush({ data: [], nextAfter: null });
    });

    it('applies search and status from the form and handles empty and failed requests', async () => {
      configure();
      const h = await RouterTestingHarness.create(path + '?after=18');
      dispatch().flush({ data: [], nextAfter: null });
      h.detectChanges();
      expect(h.routeNativeElement?.textContent).toContain('No more matching orders');
      const input = h.routeNativeElement!.querySelector<HTMLInputElement>('input[name=search]')!;
      input.value = '  #42 ';
      input.dispatchEvent(new Event('input'));
      h.routeNativeElement!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await h.fixture.whenStable();
      const searched = dispatch();
      expect(searched.request.params.get('search')).toBe('#42');
      expect(searched.request.params.has('after')).toBe(false);
      searched.flush({ data: [], nextAfter: null });
      h.detectChanges();
      const loader = TestbedHarnessEnvironment.loader(h.fixture);
      const [status, direction] = await loader.getAllHarnesses(MatSelectHarness);
      await status.clickOptions({ text: 'Requires attention' });
      await h.fixture.whenStable();
      const filtered = dispatch();
      expect(filtered.request.params.get('state')).toBe('RequiresAttention');
      expect(filtered.request.params.get('search')).toBe('#42');
      filtered.flush({}, { status: 503, statusText: 'Unavailable' });
      h.detectChanges();
      expect(h.routeNativeElement?.querySelector('[role=alert]')?.textContent).toContain('temporarily unavailable');
      const refresh = Array.from(h.routeNativeElement!.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Refresh')!;
      refresh.click();
      dispatch().flush({ data: [], nextAfter: null });
      h.detectChanges();
      await direction.clickOptions({ text: 'Lowest order ID first' });
      await h.fixture.whenStable();
      const sorted = dispatch();
      expect(sorted.request.params.get('direction')).toBe('asc');
      expect(sorted.request.params.get('state')).toBe('RequiresAttention');
      sorted.flush({ data: [], nextAfter: null });
    });
  });

  it('distinguishes loading, no matches, real empty and forbidden while retaining filter context',async()=>{
    configure();const h=await RouterTestingHarness.create('/admin/operations/checkouts?search=missing&page=2');summary();
    h.detectChanges();expect(h.routeNativeElement?.textContent).toContain('Loading');
    const r=http.expectOne(r=>r.url.endsWith('/operations/checkouts'));expect(r.request.method).toBe('GET');expect(r.request.context.get(HANDLE_ERROR_LOCALLY)).toBe(true);expect(r.request.params.get('page')).toBe('2');
    r.flush({...page,page:2});h.detectChanges();expect(h.routeNativeElement?.textContent).toContain('No matching');
    await h.navigateByUrl('/admin/operations/checkouts');http.expectOne(r=>r.url.endsWith('/operations/checkouts')).flush(page);h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('No records');
    h.routeNativeElement!.querySelector<HTMLButtonElement>('.heading button')!.click();summary();
    http.expectOne(r=>r.url.endsWith('/operations/checkouts')).flush({}, {status:403,statusText:'Forbidden'});h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('You do not have permission');http.expectNone(r=>r.method!=='GET');
  });
  it('cancels stale requests when filters change, preserves combined mail filters and detail links',async()=>{
    configure();const h=await RouterTestingHarness.create('/admin/operations/mail?state=Complete&mailState=UnknownDelivery');summary();
    const old=http.expectOne(r=>r.url.endsWith('/operations/mail'));expect(old.request.params.get('state')).toBe('Complete');expect(old.request.params.get('mailState')).toBe('UnknownDelivery');
    await h.navigateByUrl('/admin/operations/mail?state=Complete&mailState=ReviewRequired&page=2');expect(old.cancelled).toBe(true);
    http.expectOne(r=>r.url.endsWith('/operations/mail')).flush({...page,page:2,count:30,data:[{id,handoffId:id,orderId:12,invoiceId:77,state:'ReviewRequired',revision:4,attempts:2,processingState:'Complete',updatedAt:now,timing:'None',reason:'smtp_rejected'}]});
    h.detectChanges();expect(h.routeNativeElement?.textContent).toContain('smtp_rejected');
    const href=h.routeNativeElement!.querySelector<HTMLAnchorElement>(`a[href^="/admin/operations/mail/${id}"]`)!.href;
    expect(href).toContain('mailState=ReviewRequired');expect(href).toContain('returnTo=mail');
  });
  it('debounces targeted search without writes or losing independent filters',async()=>{
    configure();const h=await RouterTestingHarness.create('/admin/operations/mail?mailState=UnknownDelivery');summary();
    http.expectOne(r=>r.url.endsWith('/operations/mail')).flush(page);h.detectChanges();
    const component=h.fixture.debugElement.query(By.directive(OperationsListComponent)).componentInstance as OperationsListComponent;
    component.search('first');component.search('  invoice-42  ');
    http.expectNone(r=>r.url.endsWith('/operations/mail'));
    await new Promise(resolve=>setTimeout(resolve,420));await h.fixture.whenStable();
    const request=http.expectOne(r=>r.url.endsWith('/operations/mail'));expect(request.request.params.get('search')).toBe('invoice-42');expect(request.request.params.get('mailState')).toBe('UnknownDelivery');request.flush(page);
    http.expectNone(r=>r.method!=='GET');
  });
  it('shows accepted shipping terms without any write action', async () => {
    configure();
    const h = await RouterTestingHarness.create('/admin/operations/checkouts/' + id);
    http.expectOne(r => r.url.endsWith('/checkouts/' + id)).flush({
      checkout: row, money: null, shippingQuote: {
        countryCode: 'DE', service: 'standard', shipping: 6.25, currency: 'eur', ruleVersion: 'test-rate-v2', acceptedAt: now,
      },
    });
    h.detectChanges();
    const content = h.routeNativeElement?.textContent;
    for (const value of ['Accepted shipping quote', 'DE', 'standard', '6.25', 'test-rate-v2', 'Accepted at']) {
      expect(content).toContain(value);
    }
    http.expectNone(r => r.method !== 'GET');
  });
  it('shows missing attempts honestly and keeps provider minor units distinct',async()=>{
    configure();const h=await RouterTestingHarness.create('/admin/operations/checkouts/'+id);
    http.expectOne(r=>r.url.endsWith('/checkouts/'+id)).flush({checkout:row,money:null,paymentIntentId:null,verifiedEventId:null});h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('No attempt');
    h.routeNativeElement!.querySelector<HTMLButtonElement>('.heading button')!.click();
    http.expectOne(r=>r.url.endsWith('/checkouts/'+id)).flush({checkout:{...row,attemptId:id,amountMinor:7510,currency:'jpy'},money:null});h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('7,510 minor units');expect(h.routeNativeElement?.textContent).not.toContain('75.10');
  });
  describe('order parcel allocation', () => {
    const path = '/operations/orders/12/shipments';
    const lines = [
      { orderItemId: 31, name: 'Coat', sku: 'TEST-31', purchased: 3, fulfilled: 3, allocated: 1, available: 2 },
      { orderItemId: 32, name: 'Scarf', sku: 'TEST-32', purchased: 1, fulfilled: 1, allocated: 0, available: 1 },
    ];
    const draft = { id, revision: 1, service: 'standard', state: 'Draft', createdAt: now,
      items: [{ orderItemId: 31, quantity: 1 }] };
    const plan = {
      orderId: 12, blockReason: null, countryCode: 'DE', service: 'standard', emailState: 'UnknownDelivery',
      revision: 1, lines, parcels: [draft], history: [
        { action: 'Created', shipmentId: id, shipmentRevision: 1, revision: 1, actorId: 42, createdAt: now, reason: 'First box' },
      ],
    };
    let harness: RouterTestingHarness;
    let panel: HTMLElement;

    function request(method = 'GET', suffix = '') {
      const match = http.expectOne(r => r.url.endsWith(path + suffix) && r.method === method);
      expect(match.request.context.get(HANDLE_ERROR_LOCALLY)).toBe(true);
      return match;
    }

    async function open(current: object = plan) {
      configure();
      harness = await RouterTestingHarness.create('/admin/operations/orders/12');
      http.expectOne(r => r.url.endsWith('/orders/12')).flush({
        id: 12, orderDate: now, status: 'PaymentReceived', flowVersion: 1, lines: [],
        money: { currency: 'eur', complete: true, subtotal: 60, shipping: 5, total: 65, snapshotState: 'Captured' },
      });
      harness.detectChanges();
      request().flush(current);
      harness.detectChanges();
      await harness.fixture.whenStable();
      harness.detectChanges();
      panel = harness.routeNativeElement!.querySelector('app-order-parcels')!;
    }

    function button(text: string) {
      const result = Array.from(panel.querySelectorAll('button')).find(b => b.textContent?.trim() === text);
      if (!result) throw new Error('Missing button ' + text);
      return result;
    }

    function enter(selector: string, value: string) {
      const input = panel.querySelector<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      harness.detectChanges();
    }

    const quantity = 'input[type=number]';
    const reason = 'input[matInput]';
    const create = 'Create draft parcel';

    const remaining = 'Create one draft for all remaining units';

    it('requests all remaining units without trusting form quantities and retries the same action', async () => {
      await open();
      button(remaining).click();
      harness.detectChanges();
      expect(button(remaining).disabled).toBe(true);
      const post = request('POST', '/remaining');
      expect(post.request.body).toEqual({ commandId: expect.any(String), expectedRevision: 1 });
      post.error(new ProgressEvent('offline'));
      harness.detectChanges();
      button('Retry same request').click();
      const retry = request('POST', '/remaining');
      expect(retry.request.body).toEqual(post.request.body);
      retry.flush({ action: 'Created' });
      request().flush({ ...plan, revision: 2, lines: lines.map(l => ({ ...l, available: 0 })) });
      harness.detectChanges();
      expect(panel.textContent).not.toContain(remaining);
    });

    it('validates actual weight, replays a lost packing response and shows immutable confirmation', async () => {
      await open({ ...plan, maxPackedWeightGrams: 3000 });
      button('Pack parcel').click();
      harness.detectChanges();
      await harness.fixture.whenStable();
      expect(panel.textContent).toContain('3000 g');
      const confirm = 'Confirm packed';
      expect(button(confirm).disabled).toBe(true);
      for (const value of ['0', '-1', '1.5', '3001']) {
        enter(quantity, value);
        expect(button(confirm).disabled).toBe(true);
        expect(panel.textContent).toContain('positive whole number');
      }
      enter(quantity, '3000');
      enter('input[type=text]', '  Small box  ');
      button(confirm).click();
      const suffix = '/' + id + '/pack';
      const original = request('POST', suffix);
      expect(original.request.body).toEqual({ commandId: expect.any(String), expectedRevision: 1,
        packedWeightGrams: 3000, packaging: 'Small box' });
      original.error(new ProgressEvent('offline'));
      harness.detectChanges();
      button('Retry same request').click();
      const retry = request('POST', suffix);
      expect(retry.request.body).toEqual(original.request.body);
      retry.flush({ action: 'Packed' });
      request().flush({ ...plan, revision: 2, parcels: [{ ...draft, state: 'Packed' }],
        history: [...plan.history, { action: 'Packed', shipmentId: id, shipmentRevision: 2, revision: 2,
          packedWeightGrams: 3000, packaging: 'Small box', actorId: 55, createdAt: now, reason: 'Packed' }] });
      harness.detectChanges();
      expect(panel.textContent).toContain('Packing confirmed');
      expect(panel.textContent).toContain('3000 g');
      expect(panel.textContent).toContain('Small box');
      expect(panel.textContent).toContain('Operator #55');
      expect(panel.textContent).not.toContain('Void draft');
      expect(panel.textContent).not.toContain('Pack parcel');
    });

    const packed = { ...plan, revision: 2, parcels: [{ ...draft, revision: 2, state: 'Packed' }],
      shipping: { status: 'NotDispatched', dispatchedUnits: 0, purchasedUnits: 4, awaitingHandover: true, issueReported: false },
      history: [...plan.history, { action: 'Packed', shipmentId: id, shipmentRevision: 2, revision: 2,
        packedWeightGrams: 650, actorId: 55, createdAt: now, reason: 'Packed' }] };
    const dispatched = { ...packed, revision: 3, parcels: [{ ...draft, revision: 3, state: 'Dispatched' }],
      shipping: { ...packed.shipping, status: 'PartiallyDispatched', dispatchedUnits: 1, awaitingHandover: false },
      history: [...packed.history, { action: 'Dispatched', shipmentId: id, shipmentRevision: 3, revision: 3,
        carrier: 'Test carrier', trackingNumber: '00123', actorId: 58, createdAt: now, reason: 'Handover' }] };

    function beginDispatch() {
      button('Record dispatch').click();
      harness.detectChanges();
      expect(button('Confirm dispatch').disabled).toBe(true);
      enter('input[name=carrier]', '  Test carrier  ');
      expect(button('Confirm dispatch').disabled).toBe(true);
      panel.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
      harness.detectChanges();
    }

    it('requires physical handover and replays the same dispatch after a lost response', async () => {
      await open(packed);
      beginDispatch();
      enter('input[name=carrier]', '   ');
      expect(button('Confirm dispatch').disabled).toBe(true);
      enter('input[name=carrier]', 'Test carrier');
      enter('input[name=trackingNumber]', ' 00123 ');
      button('Confirm dispatch').click();
      const suffix = '/' + id + '/dispatch';
      const original = request('POST', suffix);
      expect(original.request.body).toEqual({ commandId: expect.any(String), expectedRevision: 2,
        carrier: 'Test carrier', trackingNumber: '00123', handoverConfirmed: true });
      original.error(new ProgressEvent('offline'));
      harness.detectChanges();
      expect(button('Confirm dispatch').disabled).toBe(true);
      button('Retry same request').click();
      const retry = request('POST', suffix);
      expect(retry.request.body).toEqual(original.request.body);
      retry.flush({ action: 'Dispatched' });
      request().flush(dispatched);
      harness.detectChanges();
      for (const text of ['Dispatch recorded', 'Partially dispatched', '650 g', 'Test carrier', '00123', 'Operator #58'])
        expect(panel.textContent).toContain(text);
      expect(panel.textContent).not.toContain('Record dispatch');
    });

    it('allows omitted tracking and refreshes on a competing dispatch', async () => {
      await open(packed);
      beginDispatch();
      button('Confirm dispatch').click();
      const attempt = request('POST', '/' + id + '/dispatch');
      expect(attempt.request.body.trackingNumber).toBeNull();
      attempt.flush({}, { status: 409, statusText: 'Conflict' });
      request().flush({ ...dispatched, shipping: { ...dispatched.shipping, status: 'FullyDispatched', dispatchedUnits: 4 } });
      harness.detectChanges();
      expect(panel.textContent).toContain('Parcel information changed');
      expect(panel.textContent).toContain('Fully dispatched');
      expect(panel.textContent).not.toContain('Record dispatch');
    });

    it('keeps the original handover visible when reporting a mistake', async () => {
      await open(dispatched);
      button('Report dispatch issue').click();
      harness.detectChanges();
      expect(button('Save issue').disabled).toBe(true);
      enter(reason, 'Check carrier');
      button('Save issue').click();
      const flag = request('POST', '/' + id + '/dispatch-issue');
      expect(flag.request.body).toEqual({ commandId: expect.any(String), expectedRevision: 3, reason: 'Check carrier' });
      flag.flush({ action: 'DispatchIssue' });
      request().flush({ ...dispatched, revision: 4, shipping: { ...dispatched.shipping, issueReported: true },
        history: [...dispatched.history, { action: 'DispatchIssue', shipmentId: id, shipmentRevision: 4,
          revision: 4, actorId: 59, createdAt: now, reason: 'Check carrier' }] });
      harness.detectChanges();
      expect(panel.textContent).toContain('Check carrier');
      expect(panel.textContent).toContain('00123');
      expect(panel.textContent).not.toContain('Report dispatch issue');
    });

    it('hides dispatch during review even if an old response still indicates a packed parcel', async () => {
      await open({ ...packed, blockReason: 'PaymentReview' });
      expect(panel.textContent).not.toContain('Record dispatch');
    });

    it('hides handover for drafts and voided parcels', async () => {
      await open({ ...plan, parcels: [draft, { ...draft, id: 'voided', state: 'Voided' }] });
      expect(panel.textContent).not.toContain('Record dispatch');
    });

    it('explains unavailable limits and preserves the manual draft workflow', async () => {
      await open({ ...plan, packingBlockReason: 'PackingProfileUnavailable' });
      expect(panel.textContent).toContain('original packing limits');
      expect(panel.textContent).not.toContain(remaining);
      expect(panel.textContent).not.toContain('Pack parcel');
      enter(quantity, '1');
      enter(reason, 'Split order');
      expect(button(create).disabled).toBe(false);
    });

    it('refreshes packing eligibility after a concurrent void', async () => {
      await open();
      button('Pack parcel').click();
      harness.detectChanges();
      enter(quantity, '500');
      button('Confirm packed').click();
      const post = request('POST', '/' + id + '/pack');
      expect(post.request.body.packaging).toBeNull();
      post.flush({}, { status: 409, statusText: 'Conflict' });
      request().flush({ ...plan, revision: 2, parcels: [{ ...draft, state: 'Voided' }] });
      harness.detectChanges();
      expect(panel.textContent).toContain('Parcel information changed');
      expect(panel.textContent).toContain('Voided');
      expect(panel.textContent).not.toContain('Pack parcel');
    });

    it('shows line balances and history, validates quantities and sends only the selected units', async () => {
      await open();
      expect(panel.textContent).toContain('First box');
      expect(panel.textContent).toContain('Operator #42');
      expect(panel.textContent).toContain('TEST-31');
      expect(panel.querySelector<HTMLInputElement>(quantity)?.max).toBe('2');
      enter(quantity, '1');
      expect(button(create).disabled).toBe(true);
      enter(reason, '  Second box  ');
      for (const invalid of ['0', '-1', '1.5', '3']) {
        enter(quantity, invalid);
        expect(button(create).disabled).toBe(true);
      }
      enter(quantity, '2');
      button(create).click();
      harness.detectChanges();
      expect(button(create).disabled).toBe(true);
      const submission = request('POST');
      expect(submission.request.body).toEqual({
        commandId: expect.any(String), expectedRevision: 1, reason: 'Second box',
        items: [{ orderItemId: 31, quantity: 2 }],
      });
      submission.flush({ action: 'Created' });
      request().flush({ ...plan, revision: 2, lines: [{ ...lines[0], allocated: 3, available: 0 }, lines[1]] });
      harness.detectChanges();
      expect(panel.querySelectorAll(quantity)).toHaveLength(1);
      expect(panel.textContent).toContain('Draft parcel created');
    });

    it('keeps the original command and revision when a response is lost', async () => {
      await open();
      enter(quantity, '1');
      enter(reason, 'Ready for packing');
      button(create).click();
      const original = request('POST');
      original.error(new ProgressEvent('offline'));
      harness.detectChanges();
      await harness.fixture.whenStable();
      expect(panel.querySelector<HTMLInputElement>(quantity)?.disabled).toBe(true);
      expect(panel.querySelector<HTMLInputElement>(reason)?.disabled).toBe(true);
      expect(button(create).disabled).toBe(true);
      button('Retry same request').click();
      const retry = request('POST');
      expect(retry.request.body).toEqual(original.request.body);
      retry.flush({ action: 'Created' });
      request().flush({ ...plan, revision: 2 });
      harness.detectChanges();
      expect(panel.textContent).not.toContain('Retry same request');
    });

    it('reloads stale allocations and requires a fresh selection after conflict', async () => {
      await open();
      enter(quantity, '1');
      enter(reason, 'New draft');
      button(create).click();
      request('POST').flush({ code: 'shipment_revision_conflict' }, { status: 409, statusText: 'Conflict' });
      request().flush({ ...plan, revision: 2, lines: lines.map(l => ({ ...l, allocated: l.purchased, available: 0 })) });
      harness.detectChanges();
      expect(panel.textContent).toContain('Parcel information changed');
      expect(panel.textContent).toContain('All units are allocated');
      expect(panel.querySelector(quantity)).toBeNull();
      expect(panel.textContent).not.toContain(create);
    });

    it('requires an explicit reason to void and retains the historical parcel', async () => {
      await open();
      button('Void draft').click();
      harness.detectChanges();
      expect(panel.querySelector(quantity)).toBeNull();
      expect(button('Confirm void').disabled).toBe(true);
      enter(reason, 'Repack together');
      button('Confirm void').click();
      const post = request('POST', '/' + id + '/void');
      expect(post.request.body).toEqual({
        commandId: expect.any(String), expectedRevision: 1, reason: 'Repack together', items: [],
      });
      post.flush({ action: 'Voided' });
      request().flush({ ...plan, revision: 2, parcels: [{ ...draft, state: 'Voided', revision: 2 }] });
      harness.detectChanges();
      expect(panel.textContent).toContain('Voided');
      expect(panel.textContent).not.toContain('Void draft');
    });

    it.each(['PaymentReview', 'ProcessingIncomplete', 'EvidenceConflict', 'DestinationUnavailable'])(
      'retains history and hides actions when blocked by %s', async blockReason => {
        await open({ ...plan, blockReason, lines: [] });
        expect(panel.textContent).toContain('First box');
        expect(panel.textContent).not.toContain('Void draft');
        expect(panel.textContent).not.toContain(create);
        expect(panel.querySelector('input')).toBeNull();
        expect(panel.querySelector('[role=status]')?.textContent?.trim()).toBeTruthy();
      });
  });

  it('renders saved USD, unavailable historical totals and only a validated invoice evidence link',async()=>{
    configure();const h=await RouterTestingHarness.create('/admin/operations/orders/12');
    http.expectOne(r=>r.url.endsWith('/orders/12')).flush({id:12,orderDate:now,status:'PaymentReceived',lines:[],money:{subtotal:60,shipping:null,total:null,currency:'usd',snapshotState:'Unresolved',complete:false,recordedAt:null,evidenceInvoiceId:null,evidenceStatus:'Unavailable'}});h.detectChanges();
    expect(h.routeNativeElement!.textContent).toContain('Parcel allocation requires verified checkout records');
    http.expectNone(r => r.url.endsWith('/orders/12/shipments'));
    const text=h.routeNativeElement!.textContent!;expect(text).toContain('$60.00');expect(text).toContain('Historical money is unresolved');expect(text).toContain('Unavailable');expect(text).not.toContain('€');
    expect(h.routeNativeElement!.querySelector('a[href^="/admin/invoices/"]')).toBeNull();
    h.routeNativeElement!.querySelector<HTMLButtonElement>('.heading button')!.click();
    http.expectOne(r=>r.url.endsWith('/orders/12')).flush({}, {status:404,statusText:'Not found'});h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('record is unavailable or does not exist');expect(h.routeNativeElement?.textContent).not.toContain('$60.00');
  });
  it('renders singleton controls without inventing a worker timestamp or writing activation',async()=>{
    configure();const h=await RouterTestingHarness.create('/admin/operations/controls');
    http.expectOne(r=>r.url.endsWith('/operations/controls')).flush({asOf:now,checkout:{newFlowEnabled:true,startsPaused:true,revision:9,changedBy:'operator',changedAt:now},worker:{enabled:false,revision:2}});h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('no change timestamp');expect(h.routeNativeElement?.textContent).toContain('not proof');http.expectNone(r=>r.method!=='GET');
  });
});
