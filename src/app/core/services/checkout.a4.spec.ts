import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { CheckoutService } from './checkout.service';
import { AccountService } from './account.service';
import { BasketService } from './basket.service';
import { CheckoutInput } from 'src/app/shared/models/checkout';

describe('durable checkout browser identity',()=>{
  let service:CheckoutService;let http:HttpTestingController;let user:BehaviorSubject<any>;let basket:any;let cleanup:ReturnType<typeof vi.fn>;
  const ids = {
    saved: '10000000-0000-4000-8000-000000000001',
    first: '10000000-0000-4000-8000-000000000002',
    second: '10000000-0000-4000-8000-000000000003',
    other: '10000000-0000-4000-8000-000000000004',
    old: '10000000-0000-4000-8000-000000000005',
    new: '10000000-0000-4000-8000-000000000006',
    original: '10000000-0000-4000-8000-000000000007',
    key: '10000000-0000-4000-8000-000000000008',
    old_key: '10000000-0000-4000-8000-000000000009',
    new_key: '10000000-0000-4000-8000-000000000010',
  };
  const input:CheckoutInput={basketId:'basket',deliveryMethodId:1,shipToAddress:{firstName:'Test',lastName:'Buyer',street:'Test',city:'Test',state:'Test',zipCode:'10000'},lines:[{productId:1,productVariantId:2,quantity:1}]};
  beforeEach(()=>{localStorage.clear();basket=null;cleanup=vi.fn().mockReturnValue(of(undefined));user=new BehaviorSubject({id:1,email:'test@example.test',token:'synthetic'});
    TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting(),provideRouter([]),{provide:AccountService,useValue:{currentUser$:user}},{provide:BasketService,useValue:{getCurrentBasketValue:()=>basket,deleteBasket:cleanup}}]});
    service=TestBed.inject(CheckoutService);http=TestBed.inject(HttpTestingController);});
  afterEach(()=>{http.verify();localStorage.clear();});
  async function tick(){await Promise.resolve();await Promise.resolve();}
  it('reuses the same request key after a lost response',async()=>{
    service.prepareCheckout(input).subscribe({error:()=>{}});await tick();const first=http.expectOne(r=>r.url.endsWith('/checkout'));const key=first.request.body.requestKey;
    first.error(new ProgressEvent('offline'));service.prepareCheckout(input).subscribe();await tick();const retry=http.expectOne(r=>r.url.endsWith('/checkout'));
    expect(retry.request.body.requestKey).toBe(key);retry.flush({id:ids.saved,state:'Preparing'});
    expect(localStorage.getItem('lilishop.checkout.v2:1')).not.toContain('clientSecret');
  });
  it('reload resumes the saved checkout and does not start another',async()=>{
    service.prepareCheckout(input).subscribe();await tick();http.expectOne(r=>r.url.endsWith('/checkout')).flush({id:ids.saved,state:'Ready'});
    service.prepareCheckout(input).subscribe();await tick();http.expectOne(r=>r.url.endsWith(`/checkout/${ids.saved}/resume`)).flush({id:ids.saved,state:'Ready'});
  });
  it.each(['prepare', 'resume', 'cancel'])(
    'keeps a newer saved checkout when an old %s response arrives', async operation => {
      const key = 'lilishop.checkout.v2:1';
      service.prepareCheckout(input).subscribe();
      await tick();
      http.expectOne(r => r.url.endsWith('/checkout')).flush({id: ids.first, state: 'Ready'});
      const request = operation === 'cancel' ? service.cancelSavedCheckout()
        : operation === 'resume' ? service.resumeSavedCheckout() : service.prepareCheckout(input);
      const error = vi.fn();
      const next = vi.fn();
      request.subscribe({next, error});
      await tick();
      const old = http.expectOne(r => r.url.includes(`/checkout/${ids.first}/`));
      const newer = JSON.stringify({requestKey: ids.new_key, checkoutId: ids.second, quoted: false});
      localStorage.setItem(key, newer);
      old.flush({id: ids.first, state: operation === 'cancel' ? 'Cancelled' : 'Ready'});
      expect(localStorage.getItem(key)).toBe(newer);
      expect(next).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith({error: {code: 'checkout_input_changed'}});
    }
  );

  it.each(['resume', 'cancel'])('never sends %s for a different tab’s saved purchase', async action => {
    const key = 'lilishop.checkout.v2:1';
    const current = JSON.stringify({requestKey: ids.key, checkoutId: ids.other, quoted: false});
    localStorage.setItem(key, current);
    const error = vi.fn();
    const response = action === 'cancel' ? service.cancelSavedCheckout('shown') : service.resumeSavedCheckout('shown');
    response.subscribe({error});
    await tick();
    expect(error).toHaveBeenCalledWith({error: {code: 'checkout_input_changed'}});
    http.expectNone(request => request.url.includes('/checkout'));
    expect(localStorage.getItem(key)).toBe(current);
  });

  it.each(['other purchase', 'different owner', 'wrong response', 'unchanged'])(
    'checks the current purchase before releasing a confirmation secret for %s', async scenario => {
      const key = 'lilishop.checkout.v2:1';
      service.prepareCheckout(input).subscribe();
      http.expectOne(r => r.url.endsWith('/checkout')).flush({id:ids.first,state:'Ready'});
      const original = localStorage.getItem(key)!;
      const next = vi.fn();
      const error = vi.fn();
      service.confirmation(ids.first).subscribe({next, error});
      await tick();
      const pending = http.expectOne(r => r.url.endsWith(`/checkout/${ids.first}/confirmation`));
      if (scenario === 'other purchase') localStorage.setItem(key, JSON.stringify({...JSON.parse(original), checkoutId: ids.second}));
      if (scenario === 'different owner') user.next({id: 2, email: 'other@example.test', token: 'synthetic'});
      const reply = {checkout: {id: scenario === 'wrong response' ? ids.second : ids.first, state: 'Ready'}, clientSecret: 'synthetic'};
      pending.flush(reply);
      await tick();
      if (scenario === 'unchanged') {
        expect(next).toHaveBeenCalledWith(reply);
        expect(error).not.toHaveBeenCalled();
      } else {
        expect(next).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledWith({error: {code: 'checkout_input_changed'}});
      }
      expect(localStorage.getItem(key)).not.toContain('clientSecret');
    }
  );

  const twoCoats: CheckoutInput = {...input, lines: [
    {productId: 40, productVariantId: 41, quantity: 1},
    {productId: 36, productVariantId: 37, quantity: 1}
  ]};
  const storage = 'lilishop.checkout.v2:1';
  const unresolved = {requestKey: ids.old_key, checkoutId: null, quoted: false};

  it('resumes the same two lines despite field order, outer whitespace and legacy fingerprints', async () => {
    const old = {lines: twoCoats.lines, shipToAddress: {...input.shipToAddress, city: ' Test '},
      deliveryMethodId: 1, basketId: 'basket'};
    localStorage.setItem('lilishop.checkout.v1:1', JSON.stringify({...unresolved, fingerprint: JSON.stringify(old), checkoutId: ids.saved}));
    basket = {id:input.basketId,items:twoCoats.lines.map(x=>({id:x.productId,productVariantId:x.productVariantId,quantity:x.quantity}))};
    service.deliveryPlan().subscribe();
    const lookup = http.expectOne(r => r.url.endsWith('/checkout/by-request/' + unresolved.requestKey));
    expect(lookup.request.body.lines).toEqual(twoCoats.lines);
    lookup.flush({found:true,checkout:{id:ids.saved,state:'Ready'},recovery:{...twoCoats,matchesBasket:true}});
    expect(localStorage.getItem('lilishop.checkout.v1:1')).toBeNull();
    expect(JSON.parse(localStorage.getItem(storage)!)).toEqual({...unresolved,checkoutId:ids.saved});
    service.prepareCheckout(twoCoats).subscribe();
    await tick();
    http.expectOne(r => r.url.endsWith(`/checkout/${ids.saved}/resume`)).flush({id: ids.saved, state: 'Ready'});
    http.expectNone(r => r.url.endsWith('/checkout'));
  });

  it('submits the two current items after a rejected checkout left no server session', async () => {
    service.prepareCheckout(input).subscribe({error: () => {}});
    await tick();
    const rejected = http.expectOne(r => r.url.endsWith('/checkout'));
    rejected.flush({code: 'stock_unavailable'}, {status: 409, statusText: 'Conflict'});
    const next = vi.fn();
    service.prepareCheckout(twoCoats).subscribe({next});
    await tick();
    const resolve = http.expectOne(r => r.url.endsWith('/checkout/by-request/' + rejected.request.body.requestKey));
    expect(resolve.request.method).toBe('GET');
    expect(resolve.request.body).toBeNull();
    resolve.flush({found: false});
    await tick();
    const fresh = http.expectOne(r => r.url.endsWith('/checkout'));
    expect(fresh.request.body.requestKey).toBe(rejected.request.body.requestKey);
    expect(fresh.request.body.lines).toEqual([...twoCoats.lines].reverse());
    fresh.flush({id: ids.new, state: 'Ready'});
    expect(next).toHaveBeenCalledWith({id: ids.new, state: 'Ready'});
    expect(JSON.parse(localStorage.getItem(storage)!).checkoutId).toBe(ids.new);
  });

  it.each(['Ready','Preparing','Verifying','ReviewRequired','PaymentVerified','Expired'])(
    'recovers an accepted %s request without submitting or cancelling either basket', async state => {
      localStorage.setItem(storage, JSON.stringify(unresolved));
      const error = vi.fn();
      service.prepareCheckout(twoCoats).subscribe({error});
      await tick();
      http.expectOne(r => r.url.endsWith('/checkout/by-request/' + unresolved.requestKey)).flush({found: true, checkout: {id: ids.saved, state}});
      await tick();
      expect(error).toHaveBeenCalledWith(expect.objectContaining({error: {code: 'checkout_input_changed'}}));
      expect(JSON.parse(localStorage.getItem(storage)!)).toEqual({...unresolved, checkoutId: ids.saved});
      http.expectNone(r => r.url.includes('/checkout'));
    }
  );

  it.each(['offline', 'empty', 'stale tab', 'owner changed'])(
    'does not replace uncertain checkout data after a failed or stale lookup (%s)', async scenario => {
      localStorage.setItem(storage, JSON.stringify(unresolved));
      const error = vi.fn();
      service.prepareCheckout(twoCoats).subscribe({error});
      await tick();
      const resolve = http.expectOne(r => r.url.endsWith('/checkout/by-request/' + unresolved.requestKey));
      if (scenario === 'stale tab') localStorage.setItem(storage, JSON.stringify({...unresolved, checkoutId: ids.other}));
      if (scenario === 'owner changed') user.next({id: 2, email: 'other@example.test', token: 'synthetic'});
      const previous = localStorage.getItem(storage);
      if (scenario === 'offline') resolve.error(new ProgressEvent('offline'));
      else resolve.flush(scenario === 'empty' ? {} : {found: false});
      await tick(); await tick();
      expect(error).toHaveBeenCalledOnce();
      expect(localStorage.getItem(storage)).toBe(previous);
      http.expectNone(r => r.url.includes('/checkout'));
    }
  );

  it('keeps the original recoverable if its delayed start wins after an empty lookup', async () => {
    localStorage.setItem(storage, JSON.stringify(unresolved));
    const error = vi.fn();
    service.prepareCheckout(twoCoats).subscribe({error});
    await tick();
    http.expectOne(r => r.url.endsWith('/checkout/by-request/' + unresolved.requestKey)).flush({found: false});
    await tick();
    const replacement = http.expectOne(r => r.url.endsWith('/checkout'));
    expect(replacement.request.body.requestKey).toBe(unresolved.requestKey);
    replacement.flush({code:'request_key_conflict'}, {status:409, statusText:'Conflict'});
    expect(error).toHaveBeenCalledOnce();
    expect(JSON.parse(localStorage.getItem(storage)!)).toEqual(unresolved);
    http.expectNone(r => r.url.includes('/confirmation'));
  });

  it('starts fresh only after a confirmed cancellation of a lost request', async () => {
    localStorage.setItem(storage, JSON.stringify(unresolved));
    service.prepareCheckout(twoCoats).subscribe();
    await tick();
    http.expectOne(r => r.url.endsWith('/checkout/by-request/' + unresolved.requestKey)).flush({found:true, checkout:{id:ids.old,state:'Cancelled'}});
    await tick();
    const fresh = http.expectOne(r => r.url.endsWith('/checkout'));
    expect(fresh.request.body.requestKey).not.toBe(unresolved.requestKey);
    fresh.flush({id:ids.new,state:'Ready'});
    expect(JSON.parse(localStorage.getItem(storage)!).checkoutId).toBe(ids.new);
  });

  it('sends a canonical country and retains only identifiers for the original checkout request', async () => {
    const shipToAddress = { ...input.shipToAddress, countryCode: ' de ' };
    service.prepareCheckout({ ...input, shipToAddress }).subscribe();
    await tick();

    const start = http.expectOne(r => r.url.endsWith('/checkout'));
    expect(start.request.body.shipToAddress.countryCode).toBe('DE');
    const saved = JSON.parse(localStorage.getItem(storage)!);
    expect(saved).toEqual({requestKey:start.request.body.requestKey,checkoutId:null,quoted:false});
    start.flush({id: ids.saved, state: 'Ready'});

    const canonicalAddress = { ...shipToAddress, countryCode: 'DE' };
    service.prepareCheckout({ ...input, shipToAddress: canonicalAddress }).subscribe();
    await tick();
    http.expectOne(r => r.url.endsWith(`/checkout/${ids.saved}/resume`)).flush({id: ids.saved, state: 'Ready'});
  });

  it('keeps the original request when retrying a countryless checkout saved by an older client', async () => {
    localStorage.setItem(storage, JSON.stringify(unresolved));
    const shipToAddress = { ...input.shipToAddress, countryCode: null };
    service.prepareCheckout({ ...input, shipToAddress }).subscribe();
    await tick();

    http.expectOne(r => r.url.endsWith('/checkout/by-request/' + unresolved.requestKey)).flush({found:false});
    const retry = http.expectOne(r => r.url.endsWith('/checkout'));
    expect(retry.request.body.requestKey).toBe(unresolved.requestKey);
    expect(retry.request.body.shipToAddress).toEqual(input.shipToAddress);
    expect(JSON.parse(localStorage.getItem(storage)!)).toEqual(unresolved);
    retry.flush({id: ids.saved, state: 'Ready'});
  });

  it('blocks a country-only edit to an already accepted checkout', async () => {
    const original = { ...input, shipToAddress: { ...input.shipToAddress, countryCode: 'DE' } };
    service.prepareCheckout(original).subscribe();
    http.expectOne(r => r.url.endsWith('/checkout')).flush({id:ids.original,state:'Ready'});
    const error = vi.fn();
    const shipToAddress = { ...original.shipToAddress, countryCode: 'AT' };
    service.prepareCheckout({ ...original, shipToAddress }).subscribe({error});
    await tick();

    const requests = http.match(r => r.url.includes('/checkout'));
    requests.forEach(request => request.flush({id: ids.original, state: 'Ready'}));
    expect(requests).toHaveLength(0);
    expect(error).toHaveBeenCalledWith({error: {code: 'checkout_input_changed'}});
  });

  it('still blocks a real address change for an accepted checkout', async () => {
    service.prepareCheckout(input).subscribe();
    http.expectOne(r => r.url.endsWith('/checkout')).flush({id:ids.original,state:'Ready'});
    const error = vi.fn();
    service.prepareCheckout({...input, shipToAddress: {...input.shipToAddress, city: 'Another city'}}).subscribe({error});
    await tick();
    expect(error).toHaveBeenCalledWith({error: {code: 'checkout_input_changed'}});
    http.expectNone(r => r.url.includes('/checkout'));
  });

  it('retires a server-confirmed cancellation on reload without replaying it', async () => {
    localStorage.setItem(storage, JSON.stringify({...unresolved, checkoutId: ids.original}));
    const next = vi.fn();
    service.retainedStatus().subscribe(next);
    await tick();
    http.expectOne(r => r.url.endsWith(`/checkout/${ids.original}`)).flush({id: ids.original, state: 'Cancelled'});
    expect(next).toHaveBeenCalledWith(null);
    expect(localStorage.getItem(storage)).toBeNull();
    http.expectNone(r => r.method === 'POST');
  });

  it('rejects changed purchase identity before a network request',async()=>{
    service.prepareCheckout(input).subscribe();await tick();http.expectOne(r=>r.url.endsWith('/checkout')).flush({id:ids.saved,state:'Ready'});
    const failure=vi.fn();service.prepareCheckout({...input,deliveryMethodId:2}).subscribe({error:failure});await tick();expect(failure).toHaveBeenCalled();http.expectNone(r=>r.url.includes('/checkout'));
  });
  it('isolates saved identities between authenticated owners',async()=>{
    service.prepareCheckout(input).subscribe();await tick();const first=http.expectOne(r=>r.url.endsWith('/checkout'));const key=first.request.body.requestKey;first.flush({id:ids.saved,state:'Ready'});
    user.next({id:2,email:'other@example.test',token:'synthetic'});service.prepareCheckout(input).subscribe();await tick();const other=http.expectOne(r=>r.url.endsWith('/checkout'));expect(other.request.body.requestKey).not.toBe(key);other.flush({id:ids.other,state:'Ready'});
  });
  it('does not discard an uncertain request on cancel',async()=>{
    service.prepareCheckout(input).subscribe({error:()=>{}});await tick();http.expectOne(r=>r.url.endsWith('/checkout')).error(new ProgressEvent('offline'));
    const failure=vi.fn();service.cancelSavedCheckout().subscribe({error:failure});await tick();expect(failure).toHaveBeenCalled();expect(localStorage.getItem('lilishop.checkout.v2:1')).not.toBeNull();
  });
  it('resolves a lost response by owner key without starting again before cancellation',async()=>{
    service.prepareCheckout(input).subscribe({error:()=>{}});await tick();const first=http.expectOne(r=>r.url.endsWith('/checkout'));const original=first.request.body;first.error(new ProgressEvent('offline'));
    service.resumeSavedCheckout().subscribe();await tick();
    const resume=http.expectOne(r=>r.url.endsWith('/checkout/by-request/'+original.requestKey));
    expect(resume.request.body).toEqual({basketId:null,lines:[]});
    resume.flush({found:true,checkout:{id:ids.saved,state:'Ready'},recovery:{...input,matchesBasket:false}});
    http.expectNone(r=>r.url.endsWith('/checkout'));
    expect(JSON.parse(localStorage.getItem('lilishop.checkout.v2:1')!).checkoutId).toBe(ids.saved);
  });
  it('clears only the paid basket after server verification',async()=>{
    basket={id:'basket',items:[{id:1,productVariantId:2,quantity:1}]};
    service.prepareCheckout(input).subscribe();await tick();http.expectOne(r=>r.url.endsWith('/checkout')).flush({id:ids.saved,state:'Ready'});
    service.status(ids.saved).subscribe();http.expectOne(r=>r.url.endsWith(`/checkout/${ids.saved}`)).flush({id:ids.saved,state:'Ready'});await tick();expect(cleanup).not.toHaveBeenCalled();
    service.status(ids.saved).subscribe();http.expectOne(r=>r.url.endsWith(`/checkout/${ids.saved}`)).flush({id:ids.saved,state:'PaymentVerified'});await tick();await tick();
    expect(cleanup).toHaveBeenCalledWith(basket);expect(localStorage.getItem('lilishop.checkout.v2:1')).toBeNull();
  });
  it('preserves a basket edited after checkout preparation',async()=>{
    service.prepareCheckout(input).subscribe();await tick();http.expectOne(r=>r.url.endsWith('/checkout')).flush({id:ids.saved,state:'Ready'});
    basket={id:'basket',items:[{id:1,productVariantId:2,quantity:3}]};
    service.status(ids.saved).subscribe();http.expectOne(r=>r.url.endsWith(`/checkout/${ids.saved}`)).flush({id:ids.saved,state:'PaymentVerified'});await tick();
    expect(cleanup).not.toHaveBeenCalled();expect(localStorage.getItem('lilishop.checkout.v2:1')).toBeNull();
  });
  it('D5b refuses a late owner lookup after logout and reauthentication as the same account', () => {
    const key = 'lilishop.checkout.v2:1';
    const pending = JSON.stringify({requestKey:ids.key,checkoutId:null,quoted:false});
    localStorage.setItem(key, pending);
    const next = vi.fn(), error = vi.fn();
    service.deliveryPlan().subscribe({next, error});
    const lookup = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/by-request/'+ids.key));
    const owner = user.value;
    user.next(null);
    user.next(owner);
    lookup.flush({found:true,checkout:{id:ids.first,state:'Ready'},recovery:{...input,matchesBasket:true}});
    expect(error).toHaveBeenCalledWith({error:{code:'checkout_input_changed'}});
    expect(next).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(pending);
    http.expectNone(r => r.url.includes('confirmation'));
  });

  it('D5b keeps an uncertain quoted request after a miss and refuses to replace its key', () => {
    const key = 'lilishop.checkout.v2:1';
    const saved = JSON.stringify({requestKey:ids.key,checkoutId:null,quoted:true});
    localStorage.setItem(key, saved);
    const error = vi.fn();
    service.prepareCheckout({...input,shippingQuote:{requestKey:ids.new_key} as any}).subscribe({error});
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/by-request/'+ids.key)).flush({found:false,checkout:null});
    expect(error).toHaveBeenCalledWith({error:{code:'checkout_outcome_uncertain'}});
    expect(localStorage.getItem(key)).toBe(saved);
    http.expectNone(r => r.method === 'POST');
  });

  it('D5b assigns an email-keyed request only after the backend recognizes the current owner', async () => {
    localStorage.setItem('lilishop.checkout.v1:synthetic@example.test', JSON.stringify({
      requestKey:ids.key,checkoutId:null,fingerprint:JSON.stringify(input)
    }));
    const first = vi.fn();
    service.deliveryPlan().subscribe(first);
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/by-request/'+ids.key)).flush({found:false,checkout:null});
    await tick();
    http.expectOne(r => r.url.endsWith('/shipping-mode')).flush({requiresQuote:true});
    expect(first).toHaveBeenCalledWith({kind:'quoted'});
    expect(localStorage.getItem('lilishop.checkout.v2:1')).toBeNull();
    user.next({id:2,token:'synthetic'});
    const next = vi.fn();
    service.deliveryPlan().subscribe(next);
    const checkout = {id:ids.first,state:'Ready'};
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/by-request/'+ids.key)).flush({found:true,checkout});
    await tick();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/by-request/'+ids.key))
      .flush({found:true,checkout,recovery:{...input,matchesBasket:false}});
    expect(next).toHaveBeenCalledWith(expect.objectContaining({kind:'saved',view:checkout}));
    expect(localStorage.length).toBe(1);
    expect(JSON.parse(localStorage.getItem('lilishop.checkout.v2:2')!)).toEqual({
      requestKey:ids.key,checkoutId:ids.first,quoted:false
    });
  });

  it('retains the verified identity if paid-basket cleanup fails',async()=>{
    basket={id:'basket',items:[{id:1,productVariantId:2,quantity:1}]};cleanup.mockReturnValue(throwError(()=>new Error('offline')));
    service.prepareCheckout(input).subscribe();await tick();http.expectOne(r=>r.url.endsWith('/checkout')).flush({id:ids.saved,state:'Ready'});
    service.status(ids.saved).subscribe();http.expectOne(r=>r.url.endsWith(`/checkout/${ids.saved}`)).flush({id:ids.saved,state:'PaymentVerified'});await tick();await tick();
    expect(localStorage.getItem('lilishop.checkout.v2:1')).not.toBeNull();
  });

});
