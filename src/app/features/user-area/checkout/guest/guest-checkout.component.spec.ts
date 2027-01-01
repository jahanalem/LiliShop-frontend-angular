import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, firstValueFrom, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountService } from 'src/app/core/services/account.service';
import { BasketService } from 'src/app/core/services/basket.service';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { LanguageService } from 'src/app/core/services/language.service';
import { LOCAL_STORAGE_KEYS } from 'src/app/shared/constants/auth';
import { GuestCheckoutComponent } from './guest-checkout.component';

const address = { firstName: 'Test', lastName: 'Buyer', street: 'Example 12', city: 'Ort',
  state: 'Sachsen', zipCode: '01234', countryCode: 'DE' };
const billToAddress = { ...address, street: 'Separate invoice address' };
const lines = [{ productId: 1, productVariantId: 7, quantity: 1 }];
const amounts = { totalMinor: 3625, currency: 'eur', subtotal: 30, shipping: 6.25, total: 36.25,
  financialHash: 'A'.repeat(64), financial: { treatment: 'Taxable' as const, productDiscountMinor: 0,
    orderDiscountMinor: 0, netMinor: 3046, taxMinor: 579, grossMinor: 3625,
    rates: [{ rateBps: 1900, netMinor: 3046, taxMinor: 579, grossMinor: 3625 }] } };
const quote = () => ({ ...amounts, id: 'offer', requestKey: '03670d39-60c3-4f4b-af3d-7cf8e588af15',
  service: 'standard', ruleVersion: 'fixture', deliveryMethodId: 1, expiresAt: new Date(Date.now() + 120000).toISOString(),
  lines: [{ productId: 1, variantId: 7, quantity: 1, unitPriceMinor: 3000 }] });
const view = () => ({ ...amounts, id: 'checkout', attemptId: 'original', shippingQuoteId: 'offer', state: 'Ready',
  expiresAt: quote().expiresAt, billToAddress });
const initial = { canStart: true, accepted: false, verified: false, challenged: false };
const active = { ...initial, csrf: 'synthetic-only' };
const verified = { ...active, verified: true, email: 'guest@example.invalid' };
const accepted = { ...verified, canStart: false, accepted: true };

describe('isolated guest purchase', () => {
  let http: HttpTestingController;
  let component: GuestCheckoutComponent;
  let account: BehaviorSubject<object | null>;

  function request(method: string, route: string, csrf?: string) {
    const test = http.expectOne({ method, url: '/api/guest/' + route });
    const { headers, withCredentials, redirect, cache } = test.request;
    expect(withCredentials).toBe(true);
    expect(cache).toBe('no-store');
    expect(redirect).toBe('error');
    expect(headers.get('X-Guest-Request')).toBe('1');
    expect(headers.get('X-Guest-CSRF')).toBe(csrf ?? null);
    expect(headers.has('Authorization')).toBe(false);
    return test;
  }
  function openVerified() {
    request('GET', 'session').flush(verified);
    request('GET', 'basket', active.csrf).flush({ version: 1, lines });
    component.shipping.set(address);
    component.billing.set(billToAddress);
    component.price();
    return request('POST', 'shipping-quotes', active.csrf);
  }

  beforeEach(() => {
    account = new BehaviorSubject<object | null>(null);
    vi.stubGlobal('location', new URL('https://localhost:49998/guest-checkout'));
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      imports: [GuestCheckoutComponent],
      providers: [
        provideHttpClient(withInterceptors([() => { throw new Error('Registered interceptor entered'); }])),
        provideHttpClientTesting(),
        { provide: AccountService, useValue: { currentUser$: account } },
        { provide: LanguageService, useValue: { currentCode: () => 'de' } },
        { provide: BasketService, useValue: { basket$: of({ id: 'untrusted', items: [
          { id: 1, productVariantId: 7, quantity: 1, price: 99, email: 'untrusted' }
        ] }) } }
      ]
    }).overrideComponent(GuestCheckoutComponent, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(GuestCheckoutComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });
  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('only discovers availability on entry and leaves a paused pilot closed', () => {
    request('GET', 'session').flush({ ...initial, canStart: false });
    component.begin();
    component.submit();
    expect(component.canQuote()).toBe(false);
  });

  it('explicitly copies selections only, uses the basket revision and rotates protection after contact verification', () => {
    request('GET', 'session').flush(initial);
    component.begin();
    component.begin();
    request('POST', 'session').flush(active);
    request('GET', 'basket', active.csrf).flush({ version: 0, lines: [] });
    component.replace();
    const update = request('PUT', 'basket', active.csrf);
    expect(update.request.body).toEqual({ version: 0, lines });
    update.flush({ version: 1, lines });
    component.email.set(verified.email);
    component.send();
    const send = request('POST', 'contact', active.csrf);
    expect(send.request.body).toEqual({ email: verified.email, language: 'de' });
    send.flush({ ...active, challenged: true, csrf: 'challenge' });
    component.code.set('12345678');
    component.verify();
    expect(component.code()).toBe('');
    request('POST', 'verify', 'challenge').flush({ code: 'guest_code_invalid' }, { status: 422, statusText: 'Invalid' });
    expect(component.problem()).toBe(component.guest.Invalid);
    component.code.set('12345679');
    component.verify();
    request('POST', 'verify', 'challenge').flush({ ...verified, csrf: 'verified' });
    component.shipping.set(address);
    component.price();
    const priced = request('POST', 'shipping-quotes', 'verified');
    expect(priced.request.body).toEqual({ basketVersion: 1, shipToAddress: address, service: 'standard' });
    priced.flush(quote());
    component.edit();
    expect(component.canQuote()).toBe(false);
    expect(component.quote()).toBeNull();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('requires explicit consent and confirms the same accepted terms only once', () => {
    const price = openVerified();
    expect(price.request.body).toEqual({ basketVersion: 1, shipToAddress: address, billToAddress, service: 'standard' });
    price.flush(quote());
    component.submit();
    http.expectNone('/api/guest/checkout');
    component.consent.set(true);
    component.submit();
    component.submit();
    const start = request('POST', 'checkout', active.csrf);
    expect(start.request.body).toMatchObject({ basketVersion: 1, requestKey: quote().requestKey,
      billToAddress, quote: { id: 'offer', financialHash: amounts.financialHash } });
    start.flush(view());
    component.submit();
    component.continue();
    const confirmation = request('POST', 'checkout/confirmation', active.csrf);
    expect(confirmation.request.body).toEqual({ attemptId: 'original', totalMinor: 3625,
      shippingQuoteId: 'offer', financialHash: amounts.financialHash, currency: 'eur' });
    confirmation.flush({ ...view(), state: 'Verifying' });
    expect(component.status()).toBe(component.text.Payment.Waiting);
    expect(component.billing()).toBeNull();
    expect(component.email()).toBe('');
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it.each([{ financialHash: 'B'.repeat(64) }, { paymentProfile: 'paypal-v1' }, { currency: 'usd' },
    { totalMinor: 3624 }, { billToAddress: address }, { shippingQuoteId: 'wrong' }])(
    'blocks a non-card or inconsistent purchase %#', override => {
      openVerified().flush(quote());
      component.consent.set(true);
      component.submit();
      request('POST', 'checkout', active.csrf).flush({ ...view(), ...override });
      expect(component.blocked()).toBe(true);
      expect(component.checkout()).toBeNull();
    });

  it('drops a stale quote when a billing address changes mid-flight', () => {
    const price = openVerified();
    component.billing.set(address);
    price.flush(quote());
    expect(component.quote()).toBeNull();
  });

  it('recovers a lost start by read only and cancels the original attempt on request', () => {
    openVerified().flush(quote());
    component.consent.set(true);
    component.submit();
    request('POST', 'checkout', active.csrf).error(new ProgressEvent('error'));
    component.submit();
    expect(component.blocked()).toBe(true);
    component.refresh();
    request('GET', 'session').flush(accepted);
    request('GET', 'checkout', active.csrf).flush({ checkout: view() });
    component.continue();
    http.expectNone('/api/guest/checkout/confirmation');
    component.cancel();
    const cancel = request('POST', 'checkout/cancel', active.csrf);
    expect(cancel.request.body).toEqual({ attemptId: 'original' });
    cancel.flush({ ...view(), state: 'CancelPending' });
    expect(component.checkout()?.state).toBe('CancelPending');
  });

  it('polls pending status and shows verified only on authoritative evidence', () => {
    vi.useFakeTimers();
    try {
      request('GET', 'session').flush(accepted);
      request('GET', 'checkout', active.csrf).flush({ checkout: { ...view(), state: 'Verifying' } });
      vi.advanceTimersByTime(2000);
      request('GET', 'checkout', active.csrf).flush({ checkout: { ...view(), state: 'PaymentVerified' } });
      vi.advanceTimersByTime(6000);
      expect(component.status()).toBe(component.guest.Paid);
    } finally { vi.useRealTimers(); }
  });

  it('clears private state on expiry and never displays provider or server messages', () => {
    openVerified().flush({ code: 'guest_csrf', detail: 'untrusted' }, { status: 403, statusText: 'Denied' });
    expect(component.problem()).toBe(component.guest.Expired);
    expect(component.session()).toBeNull();
    expect(component.billing()).toBeNull();
    expect(component.email()).toBe('');
    expect(component.basket()).toBeNull();
  });

  it.each(['account', 'storage', 'pagehide'])('invalidates in-flight work on %s', reason => {
    const price = openVerified();
    if (reason === 'account') account.next({ email: verified.email });
    if (reason === 'storage') component.storage(new StorageEvent('storage', { key: LOCAL_STORAGE_KEYS.AUTH_TOKEN }));
    if (reason === 'pagehide') component.stop();
    expect(price.cancelled).toBe(true);
    expect(component.session()).toBeNull();
    expect(component.billing()).toBeNull();
    component.refresh();
  });

  it('rejects a response if an account credential appeared before a storage event', () => {
    const price = openVerified();
    localStorage.setItem(LOCAL_STORAGE_KEYS.AUTH_TOKEN, 'fixture');
    price.flush(quote());
    expect(component.quote()).toBeNull();
    expect(component.session()).toBeNull();
  });

  it('rechecks authority on a browser cache restore without reusing reviewed terms', () => {
    openVerified().flush(quote());
    component.consent.set(true);
    component.stop();
    component.restored({ persisted: true } as PageTransitionEvent);
    request('GET', 'session').flush(initial);
    expect(component.consent()).toBe(false);
    expect(component.billing()).toBeNull();
    expect(component.quote()).toBeNull();
  });

  it('ends the session explicitly without cancelling a purchase', () => {
    request('GET', 'session').flush(accepted);
    request('GET', 'checkout', active.csrf).flush({ checkout: view() });
    component.end();
    request('DELETE', 'session', active.csrf).flush({});
    request('GET', 'session').flush(initial);
    expect(component.checkout()).toBeNull();
    expect(component.billing()).toBeNull();
    expect(component.session()?.csrf).toBeUndefined();
  });
});

describe('registered billing recovery', () => {
  const key = 'lilishop.checkout.v2:42';
  const checkoutId = '51000000-0002-4111-8111-000000000001';
  const registeredView = () => ({ ...view(), id: checkoutId });
  let checkout: CheckoutService;
  let http: HttpTestingController;
  beforeEach(() => {
    localStorage.removeItem(key);
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(),
      { provide: AccountService, useValue: { currentUser$: of({ id: 42, email: 'test@example.invalid', token: 'fixture' }) } },
      { provide: BasketService, useValue: { getCurrentBasketValue: () => ({
        id: 'registered', items: [{ id: 1, productVariantId: 7, quantity: 1 }],
      }) } }
    ] });
    checkout = TestBed.inject(CheckoutService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    localStorage.removeItem(key);
    http.verify();
  });
  const input = () => ({ shippingQuote: quote(), deliveryMethodId: 1, basketId: 'registered', lines,
    shipToAddress: address, billToAddress });

  it('recovers a lost response by original owner request key without persisting separate billing', async () => {
    const order = input();
    const started = firstValueFrom(checkout.prepareCheckout(order)).catch(() => undefined);
    await vi.waitFor(() => expect(localStorage.getItem(key)).toBeTruthy());
    const start = http.expectOne(r => r.url.endsWith('/checkout/quoted'));
    expect(start.request.body.purchase.billToAddress).toEqual(billToAddress);
    start.error(new ProgressEvent('error'));
    await started;
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ requestKey: order.shippingQuote.requestKey, checkoutId: null, quoted: true });
    const plan = firstValueFrom(checkout.deliveryPlan());
    await new Promise(resolve => setTimeout(resolve, 0));
    const lookup = http.expectOne(r => r.url.endsWith('/checkout/by-request/' + order.shippingQuote.requestKey));
    expect(lookup.request.method).toBe('POST');
    expect(lookup.request.body).toEqual({ basketId: order.basketId, lines });
    lookup.flush({ found: true, checkout: registeredView(), recovery: {
      shipToAddress: address, deliveryMethodId: 1, lines, shippingQuote: order.shippingQuote, matchesBasket: true
    } });
    expect(await plan).toMatchObject({ kind: 'saved', input: order, view: { id: checkoutId, billToAddress } });
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ requestKey: order.shippingQuote.requestKey, checkoutId, quoted: true });
    expect(localStorage.getItem('lilishop.checkout.v1:42')).toBeNull();
  });

  it('blocks a changed billing address in the accepted response', async () => {
    const started = firstValueFrom(checkout.prepareCheckout(input()));
    await vi.waitFor(() => expect(localStorage.getItem(key)).toBeTruthy());
    http.expectOne(r => r.url.endsWith('/checkout/quoted')).flush({ ...registeredView(), billToAddress: address });
    await expect(started).rejects.toMatchObject({ error: { code: 'shipping_terms_mismatch' } });
  });

  it('keeps the existing contract when billing equals shipping', async () => {
    const started = firstValueFrom(checkout.prepareCheckout({ ...input(), billToAddress: address }));
    await vi.waitFor(() => expect(localStorage.getItem(key)).toBeTruthy());
    const start = http.expectOne(r => r.url.endsWith('/checkout/quoted'));
    expect(start.request.body.purchase.billToAddress).toBeUndefined();
    start.flush({ ...registeredView(), billToAddress: null });
    await expect(started).resolves.toMatchObject({ id: checkoutId });
  });
});
