import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MatStepper } from '@angular/material/stepper';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { errorInterceptor } from 'src/app/core/interceptors/error.interceptor';
import { AccountService } from 'src/app/core/services/account.service';
import { BasketService } from 'src/app/core/services/basket.service';
import { NotificationService } from 'src/app/core/services/notification.service';
import { ShopCurrencyService } from 'src/app/core/services/shop-currency.service';
import { ErrorService } from 'src/app/core/services/utility-services/error.service';
import { IBasket } from 'src/app/shared/models/basket';
import { ShippingQuoteView } from 'src/app/shared/models/checkout';
import { ThemeService } from 'src/app/core/services/theme.service';
import { CheckoutAddress, CheckoutComponent } from '../checkout.component';
import { CheckoutPaymentComponent } from '../checkout-payment/checkout-payment.component';


describe('Shipping quote on the checkout Delivery step', () => {
  const text = TranslationKeys.Checkout.ShippingQuote;
  const address: CheckoutAddress = {
    firstName: 'Test', lastName: 'Buyer', street: 'Musterstraße 12', city: 'Testort',
    state: 'Sachsen', zipCode: '01234', countryCode: ' de ',
  };
  const initialBasket: IBasket = {
    id: 'test-basket', deliveryMethodId: 1, shippingPrice: 8.5, items: [
      { id: 2, price: 99, quantity: 1, productName: 'Lining', pictureUrl: '', brand: '', type: '' },
      { id: 1, productVariantId: 11, price: 123, quantity: 2, productName: 'Coat', pictureUrl: '', brand: '', type: '' },
    ],
  };
  const ready: ShippingQuoteView = {
    requestKey: '51000000-0003-4111-8111-000000000001', deliveryMethodId: 7,
    lines: [
      { productId: 1, variantId: 11, quantity: 2, unitPriceMinor: 2450 },
      { productId: 2, variantId: 22, quantity: 1, unitPriceMinor: 3500 },
    ],
    id: 'synthetic-quote', service: 'standard', ruleVersion: 'synthetic-rule', currency: 'eur',
    subtotal: 84, shipping: 6.25, total: 90.25, expiresAt: '2026-10-23T06:10:00.000Z',
  };
  let fixture: ComponentFixture<CheckoutComponent>;
  let http: HttpTestingController;
  let basket: BehaviorSubject<IBasket>;
  let stepper: MatStepper;
  let host: HTMLElement;
  const setShippingPrice = vi.fn();
  const confirmCardPayment = vi.fn();
  const checkout = {
    id: '51000000-0003-4111-8111-000000000002', shippingQuoteId: ready.id, state: 'Ready', orderId: 1, currency: 'eur',
    subtotal: 84, shipping: 6.25, total: 90.25, expiresAt: '2026-10-23T06:20:00.000Z',
  };
  const handleError = vi.fn();
  const quoteUrl = (request: { url: string }) => request.url.endsWith('/checkout/shipping-quotes');

  function synchronize(): void {
    fixture.detectChanges();
    TestBed.tick();
    fixture.detectChanges();
  }

  function openDelivery(quoted = true): void {
    http.expectOne(r => r.url.endsWith('/checkout/shipping-mode')).flush({ requiresQuote: quoted });
    synchronize();
    stepper.selectedIndex = 1;
    synchronize();
  }

  const status = () => host.querySelector('app-checkout-shipping-quote [role="status"]')?.textContent?.trim() ?? '';
  const checkAgain = () => host.querySelector<HTMLButtonElement>('app-checkout-shipping-quote button')!;
  const review = () => host.querySelector<HTMLButtonElement>('app-checkout-delivery button[cdkStepperNext]')!;
  const request = () => http.expectOne(quoteUrl);

  beforeEach(async () => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-23T06:00:00.000Z'));
    confirmCardPayment.mockReset().mockResolvedValue({ paymentIntent: { status: 'succeeded' } });
    vi.stubGlobal('paymentConsent', () => true);
    vi.stubGlobal('requestPaymentScript', (runtime: string) => runtime === 'v3');
    vi.stubGlobal('Stripe', function () {
      return {
        confirmCardPayment,
        elements: () => ({ create: () => ({ mount: vi.fn(), on: vi.fn(), update: vi.fn(), clear: vi.fn(), destroy: vi.fn() }) }),
      };
    });
    setShippingPrice.mockClear();
    handleError.mockClear();
    basket = new BehaviorSubject(initialBasket);
    TestBed.configureTestingModule({
      imports: [CheckoutComponent],
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])), provideHttpClientTesting(), provideRouter([]),
        { provide: AccountService, useValue: {
          currentUser$: of({ id: 1, email: 'buyer@example.test', token: 'test', emailConfirmed: true }),
          isLoggedIn: () => true, getUserAddress: () => of(address), getCurrentUser: () => of({}),
        } },
        { provide: ThemeService, useValue: { theme: signal('light') } },
        { provide: BasketService, useValue: {
          basket$: basket, basketTotal$: of({ shipping: 8.5, subtotal: 345, total: 353.5 }),
          getCurrentBasketValue: () => basket.value, setShippingPrice,
        } },
        { provide: ShopCurrencyService, useValue: { currency: signal('usd') } },
        { provide: TranslationService, useValue: { translate: (key: string) => key } },
        { provide: NotificationService, useValue: {} },
        { provide: ErrorService, useValue: { handleError } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CheckoutComponent);
    http.expectOne(request => request.method === 'GET' && request.url.endsWith('/account/addresses')).flush([]);
    synchronize();
    http.expectOne(r => r.url.endsWith('/checkout/availability')).flush({ canStart: true });
    http.expectOne(r => r.url.endsWith('/checkout/payment-configuration')).flush({ publishableKey: 'pk_test_deployment' });
    await vi.advanceTimersByTimeAsync(0);
    host = fixture.nativeElement as HTMLElement;
    stepper = fixture.debugElement.query(By.directive(MatStepper)).componentInstance;
  });

  afterEach(() => {
    fixture.destroy();
    vi.unstubAllGlobals();
    localStorage.clear();
    vi.useRealTimers();
    http.verify();
  });

  it('blocks disabled quoting even with a legacy method and price in the basket', async () => {
    openDelivery(false);
    expect(status()).toBe(text.DeliveryUnavailable);
    expect(host.querySelector('mat-radio-group')).toBeNull();
    expect(host.textContent).not.toContain('8.50');
    expect(review().disabled).toBe(true);
    stepper.next();
    synchronize();
    expect(stepper.selectedIndex).toBe(1);
    const payment = fixture.debugElement.query(By.directive(CheckoutPaymentComponent)).componentInstance;
    await payment.submitOrder();
    expect(confirmCardPayment).not.toHaveBeenCalled();
    http.expectNone(r => r.url.endsWith('/orders/deliveryMethods') || r.method === 'POST');
    checkAgain().click();
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(r => r.url.endsWith('/checkout/shipping-mode')).flush({ requiresQuote: true });
    synchronize();
    request().flush(ready);
    synchronize();
    expect(review().disabled).toBe(true);
    expect(status()).toContain('€6.25');
  });

  it('blocks new checkout on a failed mode lookup', () => {
    http.expectOne(r => r.url.endsWith('/checkout/shipping-mode')).error(new ProgressEvent('offline'));
    stepper.selectedIndex = 1;
    synchronize();
    expect(status()).toBe(text.DeliveryUnavailable);
    expect(review().disabled).toBe(true);
    expect(host.textContent).not.toContain('8.50');
  });

  it('requires acceptance and shows the same quote throughout Delivery, Review and Payment', () => {
    http.expectNone(quoteUrl);
    openDelivery();
    const pending = request();
    expect(pending.request.method).toBe('POST');
    expect(pending.request.body).toEqual({
      shipToAddress: { ...address, countryCode: 'DE' },
      service: 'standard',
      basketId: 'test-basket',
      lines: [
        { productId: 1, productVariantId: 11, quantity: 2 },
        { productId: 2, productVariantId: undefined, quantity: 1 },
      ],
    });
    expect(status()).toBe(text.Loading);
    expect(review().disabled).toBe(true);
    pending.flush(ready);
    synchronize();

    expect(status()).toContain('€6.25');
    expect(host.querySelector('mat-radio-group')).toBeNull();
    expect(host.querySelector('app-order-totals')?.textContent).toContain('€90.25');
    expect(host.textContent).not.toContain('8.50');
    expect(review().disabled).toBe(true);
    expect(checkAgain().textContent).toContain(text.AcceptCost);
    checkAgain().click();
    synchronize();
    expect(checkAgain().textContent).toContain(text.CostAccepted);
    expect(review().disabled).toBe(false);
    expect(setShippingPrice).not.toHaveBeenCalled();
    review().click();
    synchronize();
    expect(stepper.selectedIndex).toBe(2);
    expect(host.querySelector('app-basket-summary')?.textContent).toContain('€24.50');
    expect(host.querySelector('app-order-totals')?.textContent).toContain('€6.25');
    stepper.next();
    synchronize();
    expect(stepper.selectedIndex).toBe(3);
    expect(host.querySelector('app-order-totals')?.textContent).toContain('€90.25');
    expect(fixture.componentInstance.shipping.input()?.deliveryMethodId).toBe(7);
    vi.advanceTimersByTime(600000);
    synchronize();
    expect(fixture.componentInstance.shipping.input()).toBeNull();
    expect(host.querySelector('app-order-totals')?.textContent).not.toContain('90.25');
  });

  it('requires a fresh quote after an unavailable response and keeps the global error handler quiet', () => {
    openDelivery();
    request().flush({ code: 'shipping_quotes_unavailable' }, { status: 503, statusText: 'Service Unavailable' });
    synchronize();
    expect(status()).toBe(text.DeliveryUnavailable);
    expect(review().disabled).toBe(true);
    expect(handleError).not.toHaveBeenCalled();
    checkAgain().click();
    synchronize();
    expect(status()).toBe(text.Loading);
    request().flush({ ...ready, shipping: 0, total: ready.subtotal });
    synchronize();
    expect(status()).toBe(text.Free);
  });

  it.each(['quantity', 'price', 'additional', 'precision'])('blocks inconsistent quoted %s before Review', change => {
    openDelivery();
    const lines = ready.lines.map(line => ({ ...line }));
    if (change === 'quantity') lines[0].quantity++;
    if (change === 'price') lines[0].unitPriceMinor++;
    if (change === 'additional') lines.push({ ...lines[1], productId: 3, variantId: 33 });
    request().flush({ ...ready, lines, shipping: change === 'precision' ? 6.251 : ready.shipping });
    synchronize();
    expect(status()).toBe(text.DeliveryUnavailable);
    expect(review().disabled).toBe(true);
    expect(host.querySelector('app-order-totals')?.textContent).not.toContain('8.50');
  });

  it('expires the displayed offer at the deadline and asks the server again on refresh', () => {
    openDelivery();
    request().flush({ ...ready, expiresAt: new Date(Date.now() + 1000).toISOString() });
    synchronize();
    expect(status()).toContain('6.25');
    vi.advanceTimersByTime(1000);
    synchronize();
    expect(status()).toBe(text.Expired);
    expect(review().disabled).toBe(true);
    checkAgain().click();
    synchronize();
    request().flush(ready);
    synchronize();
    expect(status()).toContain('6.25');
  });

  it('cancels old work on address or basket edits and clears a displayed quote when the basket is repriced', () => {
    openDelivery();
    const original = request();
    fixture.componentInstance.checkoutModel.update(model => ({ ...model, address: { ...address, street: 'Musterstraße 14' } }));
    synchronize();
    expect(original.cancelled).toBe(true);
    const second = request();
    expect(second.request.body.shipToAddress.street).toBe('Musterstraße 14');

    const changed = { ...initialBasket, items: [{ ...initialBasket.items[0], quantity: 2 }, initialBasket.items[1]] };
    basket.next(changed);
    synchronize();
    expect(second.cancelled).toBe(true);
    const third = request();
    expect(third.request.body.lines[1].quantity).toBe(2);
    const updated = { ...ready, lines: [ready.lines[0], { ...ready.lines[1], quantity: 2 }], subtotal: 119, total: 125.25 };
    third.flush(updated);
    synchronize();
    expect(status()).toContain('6.25');

    basket.next({ ...changed, items: [{ ...changed.items[0], price: 89 }, changed.items[1]] });
    synchronize();
    expect(status()).toBe(text.Loading);
    request().flush({ ...updated, shipping: 4.5, total: 123.5 });
    synchronize();
    expect(status()).toContain('€4.50');
  });

  function acceptAndReview(offer = ready): CheckoutPaymentComponent {
    openDelivery();
    request().flush(offer);
    synchronize();
    checkAgain().click();
    synchronize();
    return openPayment();
  }

  function openPayment(): CheckoutPaymentComponent {
    review().click();
    synchronize();
    host.querySelector<HTMLButtonElement>('app-checkout-review button[mat-raised-button]')!.click();
    synchronize();
    expect(stepper.selectedIndex).toBe(3);
    const payment = fixture.debugElement.query(By.directive(CheckoutPaymentComponent)).componentInstance as CheckoutPaymentComponent;
    fixture.componentInstance.checkoutModel.update(model => ({ ...model, payment: { nameOnCard: 'Test' } }));
    payment.cardNumberValid.set(true);
    payment.cardExpiryValid.set(true);
    payment.cardCvcValid.set(true);
    synchronize();
    return payment;
  }

  const fiscalOffer = {
    ...ready, subtotal: 83, total: 89.25, financialHash: 'A'.repeat(64),
    financial: {
      treatment: 'Taxable' as const, productDiscountMinor: 250, orderDiscountMinor: 100,
      grossMinor: 8925, netMinor: 7830, taxMinor: 1095,
      rates: [
        { rateBps: 700, grossMinor: 3500, netMinor: 3271, taxMinor: 229 },
        { rateBps: 1900, grossMinor: 5425, netMinor: 4559, taxMinor: 866 },
      ],
    },
  };

  it.each(['missing', 'digest', 'discount', 'tax', 'rates'])('rejects inconsistent fiscal evidence (%s)', issue => {
    openDelivery();
    const offer = structuredClone(fiscalOffer);
    if (issue === 'missing') offer.financialHash = '';
    if (issue === 'digest') offer.financialHash = 'xxx';
    if (issue === 'discount') offer.financial.orderDiscountMinor++;
    if (issue === 'tax') offer.financial.taxMinor--;
    if (issue === 'rates') offer.financial.rates[0].rateBps = 1900;
    request().flush(offer);
    synchronize();
    expect(status()).toBe(text.DeliveryUnavailable);
    expect(review().disabled).toBe(true);
  });

  it('distinguishes explicit exemption from a missing VAT breakdown', () => {
    openDelivery();
    request().flush({ ...fiscalOffer, financial: {
      ...fiscalOffer.financial, treatment: 'SmallBusinessExempt', netMinor: 8925, taxMinor: 0,
      rates: [{ rateBps: 0, grossMinor: 8925, netMinor: 8925, taxMinor: 0 }],
    } });
    synchronize();
    const detail = host.querySelector('app-financial-summary')?.textContent;
    expect(detail).toContain(TranslationKeys.Finance.Exempt);
    expect(detail).not.toContain('0%');
  });

  it('sends only the fiscal digest and stops when confirmation changes tax at the same gross', async () => {
    const payment = acceptAndReview(fiscalOffer);
    const detail = host.querySelector('app-financial-summary')?.textContent;
    expect(detail).toContain('7%');
    expect(detail).toContain('19%');
    expect(detail).toContain('€78.30');
    expect(detail).toContain('€1.00');
    expect(host.querySelector('.order-total')?.textContent).toContain('€89.25');
    const submitted = payment.submitOrder();
    await vi.advanceTimersByTimeAsync(0);
    const start = http.expectOne(r => r.url.endsWith('/checkout/quoted'));
    expect(start.request.body.quote.financialHash).toBe(fiscalOffer.financialHash);
    expect(start.request.body.quote.financial).toBeUndefined();
    const saved = { ...checkout, subtotal: 83, total: 89.25, financial: fiscalOffer.financial };
    start.flush(saved);
    await vi.advanceTimersByTimeAsync(0);
    const changed = structuredClone(saved);
    changed.financial.rates[1].rateBps = 1800;
    http.expectOne(r => r.url.endsWith('/checkout/' + checkout.id + '/confirmation')).flush({ checkout: changed, clientSecret: 'synthetic-only' });
    await submitted;
    expect(confirmCardPayment).not.toHaveBeenCalled();
  });

  it.each(['start', 'confirmation', 'address', 'match'])('checks the accepted terms before card confirmation (%s)', async caseName => {
    const payment = acceptAndReview();
    const submitted = payment.submitOrder();
    await vi.advanceTimersByTimeAsync(0);
    const start = http.expectOne(r => r.url.endsWith('/checkout/quoted'));
    expect(start.request.body.purchase.requestKey).toBe(ready.requestKey);
    expect(start.request.body.purchase.deliveryMethodId).toBe(7);
    expect(start.request.body.quote).toEqual({
      id: ready.id, service: ready.service, ruleVersion: ready.ruleVersion, currency: 'eur', subtotal: 84, shipping: 6.25, total: 90.25,
    });
    expect(start.request.body.purchase.lines[0]).toEqual({ productId: 1, productVariantId: 11, quantity: 2 });
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual({ requestKey: ready.requestKey, checkoutId: null, quoted: true });
    expect(localStorage.getItem(legacyKey)).toBeNull();
    start.flush(caseName === 'start' ? { ...checkout, shipping: 8.5, total: 92.5 } : checkout);
    await vi.advanceTimersByTimeAsync(0);
    if (caseName !== 'start') {
      const confirmation = http.expectOne(r => r.url.endsWith('/checkout/' + checkout.id + '/confirmation'));
      if (caseName === 'address') {
        fixture.componentInstance.checkoutModel.update(model => ({ ...model, address: { ...address, street: 'Musterstraße 14' } }));
        synchronize();
      }
      confirmation.flush({
        checkout: caseName === 'confirmation' ? { ...checkout, shippingQuoteId: 'other-quote' } : checkout,
        clientSecret: 'synthetic-only',
      });
    }
    await submitted;
    if (caseName === 'match') {
      expect(confirmCardPayment).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      http.expectOne(r => r.url.endsWith('/checkout/' + checkout.id)).flush({ ...checkout, state: 'Verifying' });
      fixture.componentInstance.checkoutModel.update(model => ({ ...model, address: { ...address, street: 'Musterstraße 14' } }));
      stepper.selectedIndex = 1;
      synchronize();
      expect(host.querySelector('app-checkout-shipping-quote button')).toBeNull();
    } else {
      expect(confirmCardPayment).not.toHaveBeenCalled();
      expect(payment.isActivatedSubmitButton()).toBe(true);
    }
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual({
      requestKey: ready.requestKey, checkoutId: caseName === 'start' ? null : checkout.id, quoted: true
    });
  });

  it('shows review from a payment poll on Delivery and never reuses or cancels that payment', async () => {
    const payment = acceptAndReview();
    const submission = payment.submitOrder();
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(r => r.url.endsWith('/checkout/quoted')).flush(checkout);
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(r => r.url.endsWith('/checkout/' + checkout.id + '/confirmation')).flush({ checkout, clientSecret: 'synthetic-only' });
    await submission;
    await vi.advanceTimersByTimeAsync(1);
    getSaved().flush({ ...checkout, state: 'ReviewRequired' });
    stepper.selectedIndex = 1;
    synchronize();
    expect(status()).toBe(text.ReviewPayment);
    expect(delivery().querySelector('button')).toBeNull();
    expect(review().disabled).toBe(true);
    expect(payment.canCancel()).toBe(false);
    await payment.submitOrder();
    expect(confirmCardPayment).toHaveBeenCalledOnce();
    http.expectNone(r => r.method === 'POST');
  });

  it('explains a protected item even when this browser has no saved identity', () => {
    openDelivery();
    request().flush({ code: 'payment_under_review' }, { status: 409, statusText: 'Conflict' });
    synchronize();
    expect(status()).toContain(text.DifferentItems);
    expect(review().disabled).toBe(true);
    expect(confirmCardPayment).not.toHaveBeenCalled();
  });

  it('requires a new review when the server rejects an expired quote during submission', async () => {
    const payment = acceptAndReview();
    const submission = payment.submitOrder();
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(r => r.url.endsWith('/checkout/quoted')).flush({ code: 'shipping_quote_expired' },
      { status: 410, statusText: 'Gone' });
    await submission;
    await vi.advanceTimersByTimeAsync(0);
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(localStorage.getItem(legacyKey)).toBeNull();
    http.expectOne(r => r.url.endsWith('/checkout/shipping-mode')).flush({ requiresQuote: true });
    synchronize();
    request().flush({ ...ready, id: 'new-price' });
    synchronize();
    expect(review().disabled).toBe(true);
    expect(payment.isActivatedSubmitButton()).toBe(true);
    expect(confirmCardPayment).not.toHaveBeenCalled();
  });

  const storageKey = 'lilishop.checkout.v2:1';
  const legacyKey = 'lilishop.checkout.v1:1';
  const oldRequestKey = '51000000-0003-4111-8111-000000000003';
  const legacyId = '51000000-0003-4111-8111-000000000004';
  const newerId = '51000000-0003-4111-8111-000000000005';
  const reviewed = { ...checkout, state: 'ReviewRequired', orderId: 64, attemptId: 'earlier-attempt' };
  const savedRecord = JSON.stringify({ requestKey: ready.requestKey, checkoutId: reviewed.id, quoted: true });
  const distinct = { ...initialBasket, items: [{ ...initialBasket.items[1], productVariantId: 33 }] };
  const getSaved = () => http.expectOne(r => r.method === 'GET' && r.url.endsWith('/checkout/' + checkout.id));
  const delivery = () => host.querySelector('app-checkout-shipping-quote')!;

  function recover(view: object, quote: ShippingQuoteView | null = ready, destination: CheckoutAddress = address) {
    const key = quote?.requestKey ?? oldRequestKey;
    const lookup = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/checkout/by-request/' + key));
    // Compare current input. The second product's previously implicit variant is resolved only on the server.
    expect(lookup.request.body).toEqual({ basketId: initialBasket.id, lines: [
      { productId: 2, productVariantId: undefined, quantity: 1 },
      { productId: 1, productVariantId: 11, quantity: 2 }
    ] });
    lookup.flush({ found: true, checkout: view, recovery: {
      shipToAddress: { ...destination, countryCode: 'DE' }, deliveryMethodId: quote?.deliveryMethodId ?? 1,
      lines: [{ productId: 1, productVariantId: 11, quantity: 2 }, { productId: 2, productVariantId: 22, quantity: 1 }],
      shippingQuote: quote, matchesBasket: true
    } });
    expect(localStorage.getItem(legacyKey)).toBeNull();
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual({
      requestKey: key, checkoutId: quote ? checkout.id : legacyId, quoted: !!quote
    });
  }

  async function restoreReview() {
    openDelivery();
    const pending = request();
    localStorage.setItem(storageKey, savedRecord);
    fixture.componentInstance.shipping.reloadPlan();
    synchronize();
    expect(pending.cancelled).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    recover(reviewed);
    synchronize();
  }

  async function checkSeparate(scenario: string) {
    checkAgain().click();
    checkAgain().click();
    await vi.advanceTimersByTimeAsync(0);
    const statusRequest = getSaved();
    http.expectOne(r => r.url.endsWith('/checkout/availability')).flush({ canStart: scenario !== 'paused' });
    http.expectOne(r => r.url.endsWith('/checkout/shipping-mode')).flush({ requiresQuote: scenario !== 'disabled' });
    if (scenario === 'tab') localStorage.setItem(storageKey, JSON.stringify({ ...JSON.parse(savedRecord), checkoutId: newerId }));
    if (scenario === 'offline') statusRequest.error(new ProgressEvent('offline'));
    else statusRequest.flush(scenario === 'changed' ? { ...reviewed, state: 'Verifying' } : reviewed);
    await vi.advanceTimersByTimeAsync(0);
    synchronize();
  }

  it('explains a reviewed payment without repricing it or letting a new basket ID, quantity or address repeat its items', async () => {
    await restoreReview();
    expect(status()).toBe(text.ReviewPayment);
    expect(delivery().textContent).toContain('#64');
    expect(delivery().textContent).toContain('€90.25');
    expect(delivery().textContent).not.toContain('€6.25');
    expect(delivery().querySelector('a[href="/checkout/success?checkout=' + reviewed.id + '"]')).toBeTruthy();
    expect(delivery().querySelector('a[href="/orders/64"]')).toBeTruthy();
    fixture.componentInstance.checkoutModel.update(model => ({ ...model, address: { ...address, city: 'Elsewhere' } }));
    basket.next({ ...initialBasket, id: 'other', items: [{ ...initialBasket.items[1], quantity: 1 }, ...distinct.items] });
    synchronize();
    expect(delivery().textContent).toContain(text.DifferentItems);
    expect(delivery().querySelector('button')).toBeNull();
    expect(host.querySelector('app-order-totals')?.textContent).not.toContain('90.25');
    expect(review().disabled).toBe(true);
    expect(localStorage.getItem(storageKey)).toBe(savedRecord);
    http.expectNone(r => r.method === 'POST');
  });

  it.each(['paused', 'disabled', 'offline', 'changed', 'tab'])('retains the saved payment when a separate quote cannot be authorized (%s)', async scenario => {
    await restoreReview();
    basket.next(distinct);
    synchronize();
    expect(checkAgain().textContent).toContain(text.StartNewOrder);
    await checkSeparate(scenario);
    expect(delivery().textContent).toContain(['paused', 'disabled'].includes(scenario) ? text.StartsPaused : text.StatusFailed);
    expect(JSON.parse(localStorage.getItem(storageKey)!).checkoutId).toBe(scenario === 'tab' ? newerId : reviewed.id);
    expect(review().disabled).toBe(true);
    expect(confirmCardPayment).not.toHaveBeenCalled();
    http.expectNone(r => r.method === 'POST');
  });

  it('keeps the previous identity until explicit submission of a freshly accepted, distinct quote', async () => {
    await restoreReview();
    basket.next(distinct);
    synchronize();
    await checkSeparate('open');
    const newQuote = { ...ready, id: 'next-quote', requestKey: '51000000-0003-4111-8111-000000000006', lines: [{ ...ready.lines[0], variantId: 33 }],
      subtotal: 49, shipping: 3, total: 52 };
    const quote = request();
    expect(quote.request.body.lines).toEqual([{ productId: 1, productVariantId: 33, quantity: 2 }]);
    quote.flush(newQuote);
    synchronize();
    expect(status()).toContain('€3.00');
    expect(review().disabled).toBe(true);
    expect(delivery().textContent).toContain(text.SeparateNote);
    checkAgain().click();
    synchronize();
    const payment = openPayment();
    expect(localStorage.getItem(storageKey)).toBe(savedRecord);
    expect(payment.checkout()).toBeNull();
    expect(host.querySelector('app-order-totals')?.textContent).toContain('€52.00');
    http.expectNone(r => r.method === 'POST');
    const submission = payment.submitOrder();
    await vi.advanceTimersByTimeAsync(0);
    const start = http.expectOne(r => r.url.endsWith('/checkout/quoted'));
    expect(start.request.body.purchase.requestKey).toBe(newQuote.requestKey);
    expect(start.request.body.quote.total).toBe(52);
    const next = { ...checkout, id: '51000000-0003-4111-8111-000000000007', shippingQuoteId: newQuote.id, subtotal: 49, shipping: 3, total: 52 };
    start.flush(next);
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(r => r.url.endsWith('/checkout/' + next.id + '/confirmation')).flush({ checkout: { ...next, state: 'Verifying' } });
    await submission;
    expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual({ requestKey: newQuote.requestKey, checkoutId: next.id, quoted: true });
    expect(confirmCardPayment).not.toHaveBeenCalled();
    http.expectNone(r => r.url.includes('/' + checkout.id + '/') || r.url.endsWith('/cancel'));
  });

  it('resumes a matching legacy purchase at its saved price without consulting the current rollout', async () => {
    openDelivery();
    const pending = request();
    const original = { basketId: initialBasket.id, deliveryMethodId: 1, shipToAddress: address, lines: pending.request.body.lines };
    localStorage.setItem(legacyKey, JSON.stringify({
      requestKey: oldRequestKey, fingerprint: JSON.stringify(original), checkoutId: legacyId,
    }));
    fixture.componentInstance.shipping.reloadPlan();
    await vi.advanceTimersByTimeAsync(0);
    const legacy = { ...checkout, shippingQuoteId: undefined, id: legacyId, shipping: 8.5, total: 92.5 };
    recover(legacy, null);
    synchronize();
    expect(status()).toContain('€8.50');
    expect(review().disabled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/checkout/' + legacyId)).flush(legacy);
    const payment = openPayment();
    const submission = payment.submitOrder();
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(r => r.url.endsWith('/checkout/' + legacyId + '/resume')).flush(legacy);
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(r => r.url.endsWith('/checkout/' + legacyId + '/confirmation')).flush({ checkout: legacy, clientSecret: 'synthetic-only' });
    await submission;
    expect(confirmCardPayment).toHaveBeenCalledOnce();
    http.expectNone(r => r.url.endsWith('/checkout/shipping-mode') || r.url.endsWith('/checkout/quoted'));
  });

  it('restores a legacy checkout and stops polling after cancellation from Delivery', async () => {
    openDelivery();
    const pending = request();
    const old = {
      basketId: initialBasket.id, deliveryMethodId: 1, shipToAddress: { ...address, street: 'Other Straße 2' },
      lines: pending.request.body.lines,
    };
    localStorage.setItem(legacyKey, JSON.stringify({
      requestKey: oldRequestKey, fingerprint: JSON.stringify(old), checkoutId: legacyId,
    }));
    fixture.componentInstance.shipping.reloadPlan();
    synchronize();
    expect(pending.cancelled).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    const legacy = { ...checkout, shippingQuoteId: undefined, id: legacyId, shipping: 8.5, total: 92.5 };
    const getSaved = () => http.expectOne(r => r.method === 'GET' && r.url.endsWith('/checkout/' + legacyId));
    recover(legacy, null, old.shipToAddress);
    synchronize();
    expect(status()).toContain('€8.50');
    expect(review().disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    getSaved().flush(legacy);
    checkAgain().click();
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(r => r.url.endsWith('/checkout/' + legacyId + '/cancel')).flush({ ...legacy, state: 'Cancelled' });
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(r => r.url.endsWith('/checkout/shipping-mode')).flush({ requiresQuote: true });
    synchronize();
    request().flush(ready);
    synchronize();
    await vi.advanceTimersByTimeAsync(2500);
    expect(status()).toContain('€6.25');
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(localStorage.getItem(legacyKey)).toBeNull();
    const payment = fixture.debugElement.query(By.directive(CheckoutPaymentComponent)).componentInstance;
    expect(payment.checkout()).toBeNull();
    expect(confirmCardPayment).not.toHaveBeenCalled();
  });

  it('resolves a lost start after expiry before requesting another price', async () => {
    const payment = acceptAndReview();
    const submission = payment.submitOrder();
    await vi.advanceTimersByTimeAsync(0);
    const start = http.expectOne(r => r.url.endsWith('/checkout/quoted'));
    start.error(new ProgressEvent('offline'));
    await submission;
    vi.advanceTimersByTime(600001);
    synchronize();
    expect(payment.isActivatedSubmitButton()).toBe(true);
    await payment.resumeSavedCheckout();
    await vi.advanceTimersByTimeAsync(0);
    recover(checkout);
    synchronize();
    await vi.advanceTimersByTimeAsync(1);
    http.expectOne(r => r.url.endsWith('/checkout/' + checkout.id)).flush(checkout);
    expect(payment.checkout()?.id).toBe(checkout.id);
    expect(fixture.componentInstance.shipping.input()?.shippingQuote?.id).toBe(ready.id);
    expect(host.querySelector('app-order-totals')?.textContent).toContain('€90.25');
    const retry = payment.submitOrder();
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(r => r.url.endsWith('/checkout/' + checkout.id + '/resume')).flush(checkout);
    await vi.advanceTimersByTimeAsync(0);
    http.expectOne(r => r.url.endsWith('/checkout/' + checkout.id + '/confirmation')).flush({ checkout: { ...checkout, state: 'Verifying' } });
    await retry;
    expect(confirmCardPayment).not.toHaveBeenCalled();
    http.expectNone(quoteUrl);
  });

  it.each(['', 'AT'])('blocks quoted delivery for unsupported or missing country %j', countryCode => {
    fixture.componentInstance.checkoutModel.update(model => ({ ...model, address: { ...address, countryCode } }));
    openDelivery();
    expect(status()).toBe(text.Destination);
    http.expectNone(quoteUrl);
    expect(review().disabled).toBe(true);
  });
});
