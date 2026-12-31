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

  function setup() {
    const identity = new BehaviorSubject({ id: 1 });
    const theme = signal('light');
    const events: Record<string, (event?: unknown) => void> = {};
    const field = { on: (key: string, handler: () => void) => events[key] = handler,
      mount: vi.fn(), focus: vi.fn(), destroy: vi.fn() };
    const elements = { create: vi.fn(() => field), submit: vi.fn().mockResolvedValue({}), update: vi.fn() };
    const stripe = { elements: vi.fn(() => elements), confirmPayment: vi.fn().mockResolvedValue({}) };
    vi.stubGlobal('Stripe', () => stripe);
    const input = signal({ shippingQuote: { ...money, id: 'offer' }, basketId: 'b' });
    const api = {
      availability: () => of({ canStart: true }),
      paymentConfiguration: () => of({ publishableKey: 'pk_test_local', cardElementOrigin: origin }),
      prepareCheckout: vi.fn().mockReturnValue(of(ready)),
      confirmation: vi.fn().mockReturnValue(of({ checkout: ready, instruction: 'Collect', clientSecret: 'CANARY' })),
      status: vi.fn().mockReturnValue(of(ready)),
      resumeSavedCheckout: vi.fn()
    };
    const shipping = { input, restoredStatus$: of(null), cancellableId: signal(null), reviewedId: signal(null),
      separateFrom: signal(null), startsPaused: signal(false), saved: signal(null),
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
