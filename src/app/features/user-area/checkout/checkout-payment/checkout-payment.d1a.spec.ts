import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CdkStepper } from '@angular/cdk/stepper';
import { Router } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { AccountService } from 'src/app/core/services/account.service';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { ThemeService } from 'src/app/core/services/theme.service';
import { NotificationService } from 'src/app/core/services/notification.service';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { returnCheckout, stripeLocale } from 'src/app/core/helpers/stripe-utils';
import { CheckoutShipping } from '../checkout-shipping';
import { CheckoutPaymentComponent } from './checkout-payment.component';
import { cardTerms } from './deferred-card';
import type { PaymentProfile } from 'src/app/shared/models/checkout';

const origin = 'https://localhost:7443';
const money = { subtotal: 30, shipping: 6.25, total: 36.25, totalMinor: 3625, currency: 'eur' };
const ready = { ...money, state: 'Ready', id: 'bb0bd3b2-c36a-4f4e-abe0-4b2858c409b5',
  shippingQuoteId: 'offer', attemptId: 'attempt', expiresAt: '2099-01-01T00:00:00Z' };

describe('D1a deferred card entry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('location', new URL(origin));
    vi.stubGlobal('paymentConsent', () => true);
    vi.stubGlobal('requestPaymentScript', vi.fn(runtime => runtime === 'clover'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  function setup(paymentProfile?: PaymentProfile, savedProfile?: PaymentProfile, serverOrigin = origin) {
    const identity = new BehaviorSubject({ id: 1 });
    const theme = signal('light');
    const events: Record<string, (event?: unknown) => void> = {};
    const field = { on: (key: string, handler: () => void) => events[key] = handler,
      mount: vi.fn(), focus: vi.fn(), destroy: vi.fn() };
    const elements = { create: vi.fn(() => field), submit: vi.fn().mockResolvedValue({}), update: vi.fn() };
    const stripe = { elements: vi.fn(() => elements), confirmPayment: vi.fn().mockResolvedValue({}) };
    vi.stubGlobal('Stripe', () => stripe);
    const input = signal({ shippingQuote: { ...money, id: 'offer' }, basketId: 'b' });
    const purchase = paymentProfile ? { ...ready, paymentProfile } : ready;
    const saved = savedProfile ? { ...ready, paymentProfile: savedProfile } : null;
    const api = {
      availability: () => of({ canStart: true }),
      paymentConfiguration: () => of({ publishableKey: 'pk_test_local', cardElementOrigin: serverOrigin, paymentProfile }),
      prepareCheckout: vi.fn().mockReturnValue(of(purchase)),
      confirmation: vi.fn().mockReturnValue(of({ checkout: purchase, instruction: 'Collect', clientSecret: 'CANARY' })),
      status: vi.fn().mockReturnValue(of(saved ?? purchase)),
      resumeSavedCheckout: vi.fn()
    };
    const shipping = { input, restoredStatus$: of(saved), cancellableId: signal(null), reviewedId: signal(null),
      separateFrom: signal(null), startsPaused: signal(false), saved: signal(saved && { view: saved }),
      updateStatus: vi.fn(), isCurrent: () => true, reloadPlan: vi.fn(), remember: vi.fn() };
    const router = { navigate: vi.fn() };
    const notice = { showError: vi.fn() };
    TestBed.configureTestingModule({ providers: [
      { provide: AccountService, useValue: { currentUser$: identity } },
      { provide: CdkStepper, useValue: { previous: vi.fn() } },
      { provide: CheckoutShipping, useValue: shipping },
      { provide: CheckoutService, useValue: api },
      { provide: NotificationService, useValue: notice },
      { provide: ThemeService, useValue: { theme } },
      { provide: TranslationService, useValue: { translate: (key: string) => key } },
      { provide: Router, useValue: router }
    ] });
    TestBed.overrideComponent(CheckoutPaymentComponent, {
      set: { template: '<div #paymentElement></div><div #cardNumber></div><div #cardExpiry></div><div #cardCvc></div>' }
    });
    const fixture = TestBed.createComponent(CheckoutPaymentComponent);
    fixture.componentRef.setInput('checkoutForm', {
      address: () => ({ value: () => ({}) }),
      payment: Object.assign(() => ({ invalid: () => false }), { nameOnCard: () => ({ value: () => ' Test ' }) })
    });
    fixture.detectChanges();
    fixture.detectChanges();
    const complete = () => {
      events['ready']();
      events['change']({ complete: true, value: { type: 'card' } });
    };
    return { fixture, identity, theme, events, field, elements, stripe, api, router, notice,
      input, complete, component: fixture.componentInstance };
  }

  it.each([
    ['apple-v1', 'auto', 'never', 'apple_pay'],
    ['google-v1', 'never', 'auto', 'google_pay'],
    ['both-v1', 'auto', 'auto', 'card']
  ] as const)('D1b limits %s to the approved options and always permits card fallback', async (profile, applePay, googlePay, type) => {
    const { api, elements, stripe, component, complete, events } = setup(profile);
    expect(elements.create).toHaveBeenCalledWith('payment', expect.objectContaining({
      wallets: { applePay, googlePay, link: 'never' }
    }));
    complete();
    expect(component.isActivatedSubmitButton()).toBe(false);
    events['change']({ complete: true, value: { type } });
    expect(api.prepareCheckout).not.toHaveBeenCalled();
    await Promise.all([component.submitOrder(), component.submitOrder()]);
    expect(api.prepareCheckout).toHaveBeenCalledExactlyOnceWith(expect.anything(), null, origin, profile);
    expect(api.confirmation).toHaveBeenCalledExactlyOnceWith(ready.id, { ...ready, paymentProfile: profile }, profile);
    expect(stripe.confirmPayment).toHaveBeenCalledOnce();
    expect(component.checkout()?.state).toBe('Ready');
  });

  it('D1d uses Clover for the exact HTTPS sandbox domain without starting a purchase', () => {
    const domain = 'https://sandbox.example.test';
    vi.stubGlobal('location', new URL(domain));
    const { component, api, elements } = setup('paypal-v1', undefined, domain);
    expect(component.testMode()).toBe(true);
    expect(component.payPalOffered()).toBe(true);
    expect(elements.create).toHaveBeenCalledWith('payment', expect.objectContaining({
      layout: 'tabs', paymentMethodOrder: ['card', 'paypal']
    }));
    expect(api.prepareCheckout).not.toHaveBeenCalled();
    expect(api.confirmation).not.toHaveBeenCalled();
  });

  it.each(['http://localhost:7443', 'https://localhost:8443', 'https://other.example.test'])(
    'D1d rejects a mismatched presentation origin %s', url => {
      vi.stubGlobal('location', new URL(url));
      const { component, api } = setup('paypal-v1');
      expect(component.paymentForm()).toBe('unavailable');
      expect(window.requestPaymentScript).not.toHaveBeenCalled();
      expect(api.prepareCheckout).not.toHaveBeenCalled();
    });

  it.each(['paypal', 'card'])('D1c permits %s only on explicit submit and waits for verified status', async type => {
    const { component, events, stripe, api, router, elements } = setup('paypal-v1');
    expect(window.requestPaymentScript).toHaveBeenCalledExactlyOnceWith('clover');
    expect(stripe.elements).toHaveBeenCalledWith(expect.objectContaining({
      amount: 3625, currency: 'eur', captureMethod: 'automatic', allowedPaymentMethodTypes: ['card', 'paypal']
    }));
    expect(elements.create).toHaveBeenCalledExactlyOnceWith('payment', {
      layout: 'tabs', paymentMethodOrder: ['card', 'paypal'],
      wallets: { applePay: 'never', googlePay: 'never', link: 'never' }, fields: { billingDetails: { name: 'never' } }
    });
    expect(component.billingLabel()).toBe('Billing name');
    events['ready']();
    events['change']({ complete: false, empty: true, value: { type: '' } });
    expect(component.isActivatedSubmitButton()).toBe(true);
    events['change']({ complete: true, value: { type, billingDetails: { address: { country: 'XX' } } } });
    expect(api.prepareCheckout).not.toHaveBeenCalled();
    stripe.confirmPayment.mockResolvedValueOnce({ paymentIntent: { status: 'succeeded' } });
    await Promise.all([component.submitOrder(), component.submitOrder()]);
    expect(elements.submit).toHaveBeenCalledOnce();
    expect(api.prepareCheckout).toHaveBeenCalledExactlyOnceWith(expect.anything(), null, origin, 'paypal-v1');
    expect(api.confirmation).toHaveBeenCalledExactlyOnceWith(ready.id, { ...ready, paymentProfile: 'paypal-v1' }, 'paypal-v1');
    expect(stripe.confirmPayment).toHaveBeenCalledExactlyOnceWith({
      elements, clientSecret: 'CANARY', redirect: 'if_required',
      confirmParams: { return_url: origin + '/payments/return', payment_method_data: { billing_details: { name: 'Test' } } }
    });
    expect(returnCheckout()).toBe(ready.id);
    expect(JSON.stringify(sessionStorage) + JSON.stringify(localStorage)).not.toContain('CANARY');
    await vi.advanceTimersByTimeAsync(2000);
    expect(component.isActivatedSubmitButton()).toBe(true);
    expect(router.navigate).not.toHaveBeenCalled();
    api.status.mockReturnValue(of({ ...ready, state: 'PaymentVerified', paymentProfile: 'paypal-v1' }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(router.navigate).toHaveBeenCalledWith(['checkout/success'], { queryParams: { checkout: ready.id } });
  });

  it.each([undefined, 'both-v1'] as const)('D1c locks a retained PayPal purchase when offered %s', async offered => {
    const { component, api, stripe } = setup(offered, 'paypal-v1');
    expect(component.protectedProfile()).toBe(true);
    expect(stripe.elements).not.toHaveBeenCalled();
    await component.submitOrder();
    await component.resumeSavedCheckout();
    expect(api.prepareCheckout).not.toHaveBeenCalled();
    expect(api.confirmation).not.toHaveBeenCalled();
    expect(api.resumeSavedCheckout).not.toHaveBeenCalled();
    expect(api.status).toHaveBeenCalledWith(ready.id);
  });

  it('D1c never adds PayPal to a saved wallet or historical card', () => {
    const input = { basketId: 'original', deliveryMethodId: 1, shipToAddress: {} as never, lines: [] };
    const saved = { ...ready, state: 'Ready' as const, orderId: 1, reviewReason: null, shippingQuoteId: undefined };
    for (const paymentProfile of [undefined, 'apple-v1', 'google-v1', 'both-v1'] as const) {
      const terms = cardTerms(input, { ...saved, paymentProfile }, 'paypal-v1');
      expect(terms).not.toBeNull();
      expect(terms?.profile).toBe(paymentProfile);
      expect(terms?.presented).toBeUndefined();
    }
    expect(cardTerms(input, { ...saved, currency: 'usd', paymentProfile: 'paypal-v1' }, 'paypal-v1')).toBeNull();
  });

  it.each(['apple_pay', 'google_pay', 'link', 'unknown'])('D1c rejects mixed selection %s', async type => {
    const { component, events, api } = setup('paypal-v1');
    events['change']({ complete: true, value: { type } });
    await component.submitOrder();
    expect(component.paymentForm()).toBe('unavailable');
    expect(api.prepareCheckout).not.toHaveBeenCalled();
  });

  it('D1c rejects PayPal without a server offer', async () => {
    const { component, events, api } = setup();
    events['change']({ complete: true, value: { type: 'paypal' } });
    await component.submitOrder();
    expect(component.paymentForm()).toBe('unavailable');
    expect(api.prepareCheckout).not.toHaveBeenCalled();
  });

  it('D1c requires consent even for a saved profile', async () => {
    vi.stubGlobal('paymentConsent', () => false);
    const { stripe, component, api } = setup('paypal-v1', 'paypal-v1');
    await vi.advanceTimersByTimeAsync(30001);
    expect(component.paymentForm()).toBe('unavailable');
    expect(stripe.elements).not.toHaveBeenCalled();
    expect(api.status).toHaveBeenCalledWith(ready.id);
    expect(api.confirmation).not.toHaveBeenCalled();
  });

  it('D1c focuses the invalid form and shows only safe payment text', async () => {
    const { events, component, api, elements, field } = setup('paypal-v1');
    events['ready']();
    events['change']({ complete: true, value: { type: 'paypal' } });
    elements.submit.mockResolvedValueOnce({ error: { message: 'CANARY' } });
    await component.submitOrder();
    expect(component.elementError()).toBe('Check your payment details and try again.');
    expect(field.focus).toHaveBeenCalledOnce();
    expect(api.prepareCheckout).not.toHaveBeenCalled();
  });

  it.each(['selection', 'consent', 'profile'])('D1c discards permission after a %s change', async kind => {
    const { component, api, stripe, events } = setup('paypal-v1');
    events['ready']();
    events['change']({ complete: true, value: { type: 'paypal' } });
    const permission = new Subject<unknown>();
    api.confirmation.mockReturnValue(permission);
    const work = component.submitOrder();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.confirmation).toHaveBeenCalledOnce();
    if (kind === 'selection') {
      events['change']({ complete: true, value: { type: 'card' } });
      events['change']({ complete: true, value: { type: 'paypal' } });
    }
    if (kind === 'consent') vi.stubGlobal('paymentConsent', () => false);
    permission.next({ instruction: 'Collect', clientSecret: 'CANARY', checkout: {
      ...ready, paymentProfile: kind === 'profile' ? 'both-v1' : 'paypal-v1'
    } });
    permission.complete();
    await work;
    expect(stripe.confirmPayment).not.toHaveBeenCalled();
  });

  it.each(['reject', 'interrupt', 'leave'])('D1c protects the original purchase on %s', async kind => {
    const { component, events, stripe, api, notice, router } = setup('paypal-v1');
    events['ready']();
    events['change']({ complete: true, value: { type: 'paypal' } });
    if (kind === 'reject') stripe.confirmPayment.mockResolvedValueOnce({ error: { message: 'CANARY' } });
    else stripe.confirmPayment.mockImplementationOnce(async () => {
      if (kind === 'leave') window.dispatchEvent(new Event('pagehide'));
      throw new Error('CANARY');
    });
    await component.submitOrder();
    await vi.advanceTimersByTimeAsync(2001);
    expect(returnCheckout()).toBe(ready.id);
    expect(stripe.confirmPayment).toHaveBeenCalledOnce();
    expect(api.prepareCheckout).toHaveBeenCalledOnce();
    expect(api.confirmation).toHaveBeenCalledOnce();
    expect(router.navigate).not.toHaveBeenCalled();
    expect(component.statusMessage() + JSON.stringify(notice.showError.mock.calls)).not.toContain('CANARY');
    if (kind === 'leave') expect(api.status).not.toHaveBeenCalled();
    else expect(api.status).toHaveBeenCalledWith(ready.id);
  });

  it('D1b rejects unknown profiles before mounting', () => {
    const { stripe, component, api } = setup('future' as PaymentProfile);
    expect(component.paymentForm()).toBe('unavailable');
    expect(stripe.elements).not.toHaveBeenCalled();
    expect(api.prepareCheckout).not.toHaveBeenCalled();
  });

  it('D1b narrows a retained profile without expanding the original offer', () => {
    const input = { basketId: 'original', deliveryMethodId: 1, shipToAddress: {} as never, lines: [] };
    const saved = { ...ready, state: 'Ready' as const, orderId: 1, reviewReason: null, shippingQuoteId: undefined };
    expect(cardTerms(input, saved, 'both-v1')?.presented).toBeUndefined();
    expect(cardTerms(input, { ...saved, paymentProfile: 'both-v1' }, 'apple-v1')?.presented).toBe('apple-v1');
    expect(cardTerms(input, { ...saved, paymentProfile: 'google-v1' }, 'apple-v1')?.presented).toBeUndefined();
    expect(cardTerms(input, { ...saved, paymentProfile: 'apple-v1' }, 'both-v1')?.presented).toBe('apple-v1');
  });

  it.each(['google_pay', 'link', 'paypal'])('D1b blocks unapproved selection %s', type => {
    const { events, component, api } = setup('apple-v1');
    events['change']({ complete: true, value: { type } });
    expect(component.paymentForm()).toBe('unavailable');
    expect(api.prepareCheckout).not.toHaveBeenCalled();
  });

  it.each(['dismiss', 'reject'])('D1b reads status after %s without cancellation or replay', async kind => {
    const { api, component, complete, stripe, notice } = setup('google-v1');
    complete();
    if (kind === 'dismiss') stripe.confirmPayment.mockResolvedValueOnce({ error: { message: 'CANARY' } });
    else stripe.confirmPayment.mockRejectedValueOnce(new Error('CANARY'));
    await component.submitOrder();
    await vi.advanceTimersByTimeAsync(2001);
    expect(api.status).toHaveBeenCalledWith(ready.id);
    expect(component.statusMessage()).not.toContain('CANARY');
    expect(JSON.stringify(notice.showError.mock.calls)).not.toContain('CANARY');
    expect(api.prepareCheckout).toHaveBeenCalledOnce();
    expect(api.confirmation).toHaveBeenCalledOnce();
    expect(stripe.confirmPayment).toHaveBeenCalledOnce();
  });

  it('D1b drops late wallet callbacks on teardown', async () => {
    const { fixture, complete, component, stripe, field, api } = setup('apple-v1');
    complete();
    let reject!: (reason: Error) => void;
    stripe.confirmPayment.mockReturnValue(new Promise((_, fail) => { reject = fail; }));
    const work = component.submitOrder();
    await vi.advanceTimersByTimeAsync(0);
    expect(stripe.confirmPayment).toHaveBeenCalledOnce();
    fixture.destroy();
    reject(new Error('CANARY'));
    await work;
    await vi.advanceTimersByTimeAsync(3000);
    expect(field.destroy).toHaveBeenCalled();
    expect(api.status).not.toHaveBeenCalled();
  });

  it('D1b rejects a different accepted profile before permission', async () => {
    const { complete, component, api, stripe } = setup('apple-v1');
    complete();
    api.prepareCheckout.mockReturnValue(of({ ...ready, paymentProfile: 'both-v1' }));
    await component.submitOrder();
    expect(api.confirmation).not.toHaveBeenCalled();
    expect(stripe.confirmPayment).not.toHaveBeenCalled();
  });

  it('refuses a conflicting runtime even if a Stripe global is available', () => {
    vi.stubGlobal('requestPaymentScript', () => false);
    const { api, stripe, component } = setup();
    expect(component.paymentForm()).toBe('unavailable');
    expect(stripe.elements).not.toHaveBeenCalled();
    expect(api.prepareCheckout).not.toHaveBeenCalled();
    expect(api.confirmation).not.toHaveBeenCalled();
  });

  it('mounts only the restricted deferred element and waits for explicit submit', async () => {
    const { api, elements, stripe, component, complete, theme, fixture, router } = setup();
    expect(window.requestPaymentScript).toHaveBeenCalledExactlyOnceWith('clover');
    expect(stripe.elements).toHaveBeenCalledWith(expect.objectContaining({
      amount: 3625, currency: 'eur', mode: 'payment', captureMethod: 'automatic', allowedPaymentMethodTypes: ['card']
    }));
    expect(elements.create).toHaveBeenCalledExactlyOnceWith('payment', {
      wallets: { applePay: 'never', googlePay: 'never', link: 'never' }, fields: { billingDetails: { name: 'never' } }
    });
    expect(component.isActivatedSubmitButton()).toBe(true);
    complete();
    theme.set('dark');
    fixture.detectChanges();
    expect(elements.update).toHaveBeenCalledWith({ appearance: { theme: 'night' } });
    expect(api.prepareCheckout).not.toHaveBeenCalled();
    await Promise.all([component.submitOrder(), component.submitOrder()]);
    expect(elements.submit).toHaveBeenCalledOnce();
    expect(elements.submit).toHaveBeenCalledBefore(api.prepareCheckout);
    expect(api.prepareCheckout).toHaveBeenCalledBefore(api.confirmation);
    expect(api.confirmation).toHaveBeenCalledWith(ready.id, ready);
    expect(stripe.confirmPayment).toHaveBeenCalledExactlyOnceWith({
      elements, clientSecret: 'CANARY', redirect: 'if_required',
      confirmParams: { return_url: origin + '/payments/return', payment_method_data: { billing_details: { name: 'Test' } } }
    });
    expect(returnCheckout()).toBe(ready.id);
    expect(JSON.stringify(sessionStorage) + JSON.stringify(localStorage)).not.toContain('CANARY');
    await vi.advanceTimersByTimeAsync(2000);
    expect(router.navigate).not.toHaveBeenCalled();
    expect(component.isActivatedSubmitButton()).toBe(true);
    api.status.mockReturnValue(of({ ...ready, state: 'PaymentVerified' }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(router.navigate).toHaveBeenCalledWith(['checkout/success'], { queryParams: { checkout: ready.id } });
  });

  it('fails validation locally and redacts provider errors', async () => {
    const { elements, component, complete, api, field, stripe, notice } = setup();
    complete();
    elements.submit.mockResolvedValueOnce({ error: { message: 'CANARY' } });
    await component.submitOrder();
    expect(field.focus).toHaveBeenCalled();
    expect(component.elementError()).not.toContain('CANARY');
    expect(api.prepareCheckout).not.toHaveBeenCalled();
    stripe.confirmPayment.mockResolvedValueOnce({ error: { message: 'CANARY' } });
    await component.submitOrder();
    expect(notice.showError).toHaveBeenCalledWith(expect.not.stringContaining('CANARY'));
  });

  it.each(['Wait', 'Review', 'ContinueAction', 'unknown', undefined])('does not collect on %s', async instruction => {
    const { api, stripe, component, complete } = setup();
    complete();
    api.confirmation.mockReturnValue(of({ checkout: ready, instruction, clientSecret: 'CANARY' }));
    await component.submitOrder();
    expect(stripe.confirmPayment).not.toHaveBeenCalled();
  });

  it.each(['owner', 'quote', 'destroy', 'consent', 'attempt', 'amount'])('discards late authority after %s changes', async kind => {
    const { fixture, identity, input, stripe, complete, api, component } = setup();
    complete();
    const response = new Subject<unknown>();
    api.confirmation.mockReturnValue(response);
    const submitted = component.submitOrder();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.confirmation).toHaveBeenCalledOnce();
    if (kind === 'owner') identity.next({ id: 2 });
    if (kind === 'quote') input.set({ ...input(), shippingQuote: { ...money, id: 'changed' } });
    if (kind === 'destroy') fixture.destroy();
    if (kind === 'consent') vi.stubGlobal('paymentConsent', () => false);
    response.next({ instruction: 'Collect', clientSecret: 'CANARY', checkout: { ...ready,
      attemptId: kind === 'attempt' ? 'wrong' : ready.attemptId, totalMinor: kind === 'amount' ? 3626 : 3625 } });
    response.complete();
    await submitted;
    expect(stripe.confirmPayment).not.toHaveBeenCalled();
  });

  it('disposes private payment state and an outstanding manual status read when the owner changes', async () => {
    const { api, component, identity, field, stripe } = setup();
    component.checkout.set({ ...ready, state: 'Ready', orderId: 1, reviewReason: null,
      billToAddress: { firstName: 'Synthetic', lastName: 'Fixture',
      street: 'Marker', city: 'Test', state: 'Test', zipCode: '00000', countryCode: 'DE' } });
    const delayed = new Subject<unknown>();
    api.status.mockReturnValue(delayed);
    const pending = component.resumeSavedCheckout();
    expect(delayed.observed).toBe(true);
    identity.next({ id: 2 });
    expect(delayed.observed).toBe(false);
    delayed.next(ready);
    delayed.complete();
    await pending;
    expect(component.checkout()).toBeNull();
    expect(component.statusMessage()).toBe('');
    expect(field.destroy).toHaveBeenCalledOnce();
    expect(api.prepareCheckout).not.toHaveBeenCalled();
    expect(stripe.confirmPayment).not.toHaveBeenCalled();
  });

  it('rejects lost permission and preserves manual status access without restarting', async () => {
    const { api, component, complete, stripe } = setup();
    complete();
    api.confirmation.mockReturnValue(throwError(() => new Error('CANARY')));
    await component.submitOrder();
    expect(component.statusMessage()).not.toContain('CANARY');
    await component.resumeSavedCheckout();
    expect(api.status).toHaveBeenCalledWith(ready.id);
    expect(api.resumeSavedCheckout).not.toHaveBeenCalled();
    expect(stripe.confirmPayment).not.toHaveBeenCalled();
  });

  it('fails closed on load errors and ignores stale readiness', () => {
    const { events, field, component } = setup();
    events['loaderror']();
    events['ready']();
    expect(field.destroy).toHaveBeenCalledOnce();
    expect(component.paymentForm()).toBe('unavailable');
  });

  it('discards a validated form if the quote changes before submit returns', async () => {
    const { component, fixture, complete, input, api, field, elements } = setup();
    complete();
    let finish!: () => void;
    elements.submit.mockReturnValue(new Promise(resolve => { finish = () => resolve({}); }));
    const submission = component.submitOrder();
    input.set({ basketId: 'b', shippingQuote: { ...money, id: 'other' } });
    fixture.detectChanges();
    finish();
    await submission;
    expect(field.destroy).toHaveBeenCalledOnce();
    expect(api.prepareCheckout).not.toHaveBeenCalled();
    expect(api.confirmation).not.toHaveBeenCalled();
  });

  it('blocks work if the consent loader reports a script failure', async () => {
    const { complete, component, api, field } = setup();
    complete();
    window.dispatchEvent(new Event('payment-script-failed'));
    await component.submitOrder();
    expect(field.destroy).toHaveBeenCalledOnce();
    expect(component.paymentForm()).toBe('unavailable');
    expect(api.prepareCheckout).not.toHaveBeenCalled();
  });

  it('times out a silent iframe', async () => {
    const { component } = setup();
    await vi.advanceTimersByTimeAsync(30001);
    expect(component.paymentForm()).toBe('unavailable');
  });

  it('does not use a pre-existing runtime after consent refusal', async () => {
    vi.stubGlobal('paymentConsent', () => false);
    const { stripe, component } = setup();
    await vi.advanceTimersByTimeAsync(30001);
    expect(stripe.elements).not.toHaveBeenCalled();
    expect(component.paymentForm()).toBe('unavailable');
  });

  it('maps supported locales and restores old purchases from server cents only', () => {
    expect(['en','de','fa','ru','es','hi','zh','ar','tr','da','sv'].map(stripeLocale))
      .toEqual(['en','de','en','ru','es','en','zh','ar','tr','da','sv']);
    const old = { basketId: 'b', deliveryMethodId: 1, shipToAddress: {} as never, lines: [] };
    expect(cardTerms(old)).toBeNull();
    expect(cardTerms(old, { ...ready, state: 'Ready', orderId: 1, reviewReason: null, shippingQuoteId: undefined })?.amount).toBe(3625);
  });
});
