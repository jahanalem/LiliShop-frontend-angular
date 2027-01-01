import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { errorInterceptor } from 'src/app/core/interceptors/error.interceptor';
import { ErrorService } from 'src/app/core/services/utility-services/error.service';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AccountService } from 'src/app/core/services/account.service';
import { CdkStepper } from '@angular/cdk/stepper';
import { Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { CheckoutShipping } from '../checkout-shipping';
import { CheckoutPaymentComponent } from './checkout-payment.component';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { BasketService } from 'src/app/core/services/basket.service';
import { NotificationService } from 'src/app/core/services/notification.service';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { ThemeService } from 'src/app/core/services/theme.service';
import { TextInputComponent } from 'src/app/shared/components/text-input/text-input.component';
const stripeConstructor=vi.fn(function(){return stripe;});
const stripe={confirmCardPayment:vi.fn(),elements:()=>({create:()=>({mount:vi.fn(),on:vi.fn(),update:vi.fn(),destroy:vi.fn()})})};
@Component({selector:'app-text-input',template:'',inputs:['label','field']}) class TextFieldStub {}
describe('rendered A4 payment states',()=>{
  const quoteKey = '51000000-0001-4111-8111-000000000001';
  const key = 'lilishop.checkout.v2:1';
  const legacyKey = 'lilishop.checkout.v1:1';
  const ready={id:'51000000-0001-4111-8111-000000000002',attemptId:'attempt',state:'Ready',orderId:1,expiresAt:'2026-10-23T06:20:00Z',subtotal:60,shipping:5,total:65,currency:'eur',reviewReason:null};
  function render(overrides:any={}, useHttp = false) {
    const service={availability:vi.fn().mockReturnValue(of({canStart:true})),
      paymentConfiguration:vi.fn().mockReturnValue(of({publishableKey:'pk_test_deployment'})),retainedStatus:vi.fn().mockReturnValue(of(null)),prepareCheckout:vi.fn().mockReturnValue(of(ready)),
      confirmation:vi.fn().mockReturnValue(of({checkout:ready,clientSecret:'synthetic-secret'})),status:vi.fn().mockReturnValue(of(ready)),...overrides};
    const router={navigate:vi.fn()};
    TestBed.configureTestingModule({providers:[{provide:AccountService,useValue:{currentUser$:of({id:1})}},{provide:CdkStepper,useValue:{previous:vi.fn()}},
      ...(useHttp ? [provideHttpClient(withInterceptors([errorInterceptor])), provideHttpClientTesting(), CheckoutService,
        {provide:ErrorService,useValue:{handleError:vi.fn()}},
        {provide:AccountService,useValue:{currentUser$:of({id:1,email:'buyer@example.test',token:'synthetic'})}}]
        : [{provide:CheckoutService,useValue:service}]),
      {provide:CheckoutShipping, useFactory: () => ({
        restoredStatus$: inject(CheckoutService).retainedStatus(), cancellableId: signal(null),
        isCurrent: () => true, remember: vi.fn(), reloadPlan: vi.fn(), updateStatus: vi.fn(),
        separateFrom: signal(null), reviewedId: signal(null), startsPaused: signal(false),
        input: () => ({
          basketId:'basket', deliveryMethodId:1,
          shipToAddress:{firstName:'Test',lastName:'Buyer',street:'Test',city:'Test',state:'Test',zipCode:'10000',countryCode:'DE'},
          lines:[{productId:40,productVariantId:41,quantity:1},{productId:36,productVariantId:37,quantity:1}],
          shippingQuote:{id:'quote',requestKey:quoteKey,deliveryMethodId:1,service:'standard',
            ruleVersion:'synthetic',currency:'eur',subtotal:7600,shipping:5,total:7605}
        })
      })},
      {provide:BasketService,useValue:{getCurrentBasketValue:()=>({id:'basket',items:useHttp
        ? [{id:40,productVariantId:41,quantity:1},{id:36,productVariantId:37,quantity:1}]
        : [{id:1,productVariantId:2,quantity:2}]})}},
      {provide:NotificationService,useValue:{showError:vi.fn()}},{provide:TranslationService,useValue:{translate:(key:string)=>key}},
      {provide:ThemeService,useValue:{theme:signal('light')}},{provide:Router,useValue:router}]});
    TestBed.overrideComponent(CheckoutPaymentComponent,{remove:{imports:[TextInputComponent]},add:{imports:[TextFieldStub]}});
    const fixture=TestBed.createComponent(CheckoutPaymentComponent);
    fixture.componentRef.setInput('checkoutForm',{address:()=>({value:()=>({firstName:'Test',lastName:'Buyer',street:'Test',city:'Test',state:'Test',zipCode:'10000'})}),
      payment:Object.assign(()=>({invalid:()=>false}),{nameOnCard:()=>({value:()=> 'Test'})})});
    fixture.detectChanges();const component=fixture.componentInstance;
    component.cardNumberValid.set(true);component.cardExpiryValid.set(true);component.cardCvcValid.set(true);fixture.detectChanges();
    return {fixture,component,service,router};
  }
  beforeEach(()=>{
    vi.stubGlobal('paymentConsent',()=>true);
    vi.stubGlobal('requestPaymentScript',vi.fn(runtime=>runtime==='v3'));
    stripeConstructor.mockClear();vi.stubGlobal('Stripe',stripeConstructor);stripe.confirmCardPayment.mockReset();
    stripe.confirmCardPayment.mockResolvedValue({paymentIntent:{status:'succeeded'}});vi.useFakeTimers();
  });
  afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
  it('uses the server-selected public key before mounting Stripe',()=>{
    const {fixture,service}=render();
    expect(service.paymentConfiguration).toHaveBeenCalledOnce();
    expect(window.requestPaymentScript).toHaveBeenCalledExactlyOnceWith('v3');
    expect(stripeConstructor).toHaveBeenCalledWith('pk_test_deployment');fixture.destroy();
  });
  it('waits for deployment configuration even when Stripe.js is already loaded',()=>{
    const config=new Subject<any>();const {fixture,component}=render({paymentConfiguration:()=>config});
    expect(window.requestPaymentScript).not.toHaveBeenCalled();
    expect(stripeConstructor).not.toHaveBeenCalled();expect(component.cardNumber).toBeUndefined();
    config.next({publishableKey:'pk_test_anotherdeployment'});config.complete();
    expect(stripeConstructor).toHaveBeenCalledWith('pk_test_anotherdeployment');fixture.destroy();
  });
  it('keeps the form disabled when server configuration fails without falling back to a build-time key',()=>{
    const {fixture,component}=render({paymentConfiguration:()=>throwError(()=>new Error('offline'))});fixture.detectChanges();
    expect(stripeConstructor).not.toHaveBeenCalled();expect(component.cardNumber).toBeUndefined();
    expect(fixture.nativeElement.querySelector('button[mat-raised-button]').disabled).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Payment form is temporarily unavailable');
    expect(fixture.nativeElement.querySelector('fieldset').disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('.payment-fields').textContent).toContain('Card number');
    fixture.destroy();
  });
  it.each(['pk_live_synthetic','sk_test_private','pk_test_bad key'])('rejects invalid public configuration %s',publishableKey=>{
    const {fixture,component}=render({paymentConfiguration:()=>of({publishableKey})});
    expect(stripeConstructor).not.toHaveBeenCalled();expect(component.cardNumber).toBeUndefined();fixture.destroy();
  });
  it('cancels configuration loading when the checkout is destroyed',()=>{
    const config=new Subject<any>();const {fixture,component}=render({paymentConfiguration:()=>config});fixture.destroy();
    config.next({publishableKey:'pk_test_deferred'});config.complete();
    expect(stripeConstructor).not.toHaveBeenCalled();expect(component.cardNumber).toBeUndefined();
  });
  it('renders a disabled submit while preparation is pending and ignores repeated clicks',async()=>{
    const pending=new Subject<any>();const {fixture,component,service}=render({prepareCheckout:vi.fn().mockReturnValue(pending)});
    const submitted=component.submitOrder();await component.submitOrder();fixture.detectChanges();
    expect(service.prepareCheckout).toHaveBeenCalledTimes(1);expect(stripe.confirmCardPayment).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('button[mat-raised-button]').disabled).toBe(true);
    pending.next({...ready,state:'ReviewRequired'});pending.complete();await submitted;fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('needs review');expect(stripe.confirmCardPayment).not.toHaveBeenCalled();fixture.destroy();
  });
  it('waits for confirmation authorization and never navigates based on browser success',async()=>{
    const pending=new Subject<any>();const {fixture,component,service,router}=render({confirmation:vi.fn().mockReturnValue(pending)});
    const submitted=component.submitOrder();await Promise.resolve();await Promise.resolve();expect(service.confirmation).toHaveBeenCalledWith(ready.id);expect(stripe.confirmCardPayment).not.toHaveBeenCalled();
    pending.next({checkout:ready,clientSecret:'synthetic-secret'});pending.complete();await submitted;expect(stripe.confirmCardPayment).toHaveBeenCalledOnce();expect(router.navigate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);fixture.detectChanges();expect(router.navigate).not.toHaveBeenCalled();fixture.destroy();
  });
  it('shows disabled card fields during a pause and enables them after a read-only retry', async () => {
    const initialAvailability = new Subject<{canStart: boolean}>();
    const availability = vi.fn().mockReturnValueOnce(initialAvailability).mockReturnValue(of({canStart:true}));
    const {fixture, component, service} = render({availability});
    try {
      const root = fixture.nativeElement;
      const fields = [component.cardNumber!, component.cardExpiry!, component.cardCvc!];
      expect(root.querySelector('fieldset').disabled).toBe(true);
      initialAvailability.next({canStart:false});
      fixture.detectChanges();
      expect(root.textContent).toContain('temporarily unavailable');
      expect(root.textContent).not.toContain('Resume saved checkout');
      expect(root.querySelector('.payment-fields').closest('[hidden]')).toBeNull();
      expect(Array.from<HTMLElement>(root.querySelectorAll('.stripe-field-label')).map(label => label.textContent?.trim()))
        .toEqual(['Card number', 'Expiry date', 'CVC']);
      expect(root.querySelector('fieldset').disabled).toBe(true);
      expect(root.querySelector('button[mat-raised-button]').disabled).toBe(true);
      for (const field of fields) {
        expect(field.mount).toHaveBeenCalledOnce();
        expect(field.update).toHaveBeenLastCalledWith(expect.objectContaining({disabled:true}));
      }
      await component.submitOrder();
      expect(service.paymentConfiguration).toHaveBeenCalledOnce();
      expect(stripeConstructor).toHaveBeenCalledOnce();
      const retry = Array.from<HTMLButtonElement>(root.querySelectorAll('button'))
        .find(button => button.textContent?.includes('Check availability'));
      retry!.click();
      fixture.detectChanges();
      expect(availability).toHaveBeenCalledTimes(2);
      expect(service.paymentConfiguration).toHaveBeenCalledOnce();
      for (const field of fields) {
        expect(field.mount).toHaveBeenCalledOnce();
        expect(field.update).toHaveBeenLastCalledWith(expect.objectContaining({disabled:false}));
      }
      expect(root.querySelector('fieldset').disabled).toBe(false);
      expect(root.querySelector('button[mat-raised-button]').disabled).toBe(false);
      expect(service.prepareCheckout).not.toHaveBeenCalled();
      expect(stripe.confirmCardPayment).not.toHaveBeenCalled();
    } finally { fixture.destroy(); }
  });

  it('fails closed when the check is offline and cancels a delayed retry on exit', async () => {
    const result = new Subject<{canStart:boolean}>();
    const availability = vi.fn().mockReturnValueOnce(throwError(() => new Error('offline'))).mockReturnValue(result);
    const {fixture, component, service} = render({availability});
    expect(fixture.nativeElement.textContent).toContain('Could not check checkout availability');
    expect(fixture.nativeElement.querySelector('fieldset').disabled).toBe(true);
    component.checkAvailability();
    component.checkAvailability();
    await component.submitOrder();
    expect(availability).toHaveBeenCalledTimes(2);
    expect(service.prepareCheckout).not.toHaveBeenCalled();
    fixture.destroy();
    result.next({canStart:true});
    expect(component.availability()).toBe('checking');
    expect(service.paymentConfiguration).toHaveBeenCalledOnce();
    expect(stripeConstructor).toHaveBeenCalledOnce();
  });

  it('handles a 503 after card entry once, retaining the two-item request without replay or a global toast', async () => {
    localStorage.removeItem(key);
    const {fixture, component} = render({}, true);
    const http = TestBed.inject(HttpTestingController);
    try {
      const availability = http.expectOne(r => r.url.endsWith('/checkout/availability'));
      expect(availability.request.method).toBe('GET');
      availability.flush({canStart:true});
      http.expectOne(r => r.url.endsWith('/checkout/payment-configuration')).flush({publishableKey:'pk_test_deployment'});
      await vi.advanceTimersByTimeAsync(0);
      const submission = component.submitOrder();
      await vi.advanceTimersByTimeAsync(0);
      const start = http.expectOne(r => r.url.endsWith('/checkout/quoted'));
      expect(start.request.body.purchase.lines).toHaveLength(2);
      start.flush({code:'checkout_paused'}, {status:503, statusText:'Service Unavailable'});
      await submission;
      fixture.detectChanges();
      expect(TestBed.inject(ErrorService).handleError).not.toHaveBeenCalled();
      expect(TestBed.inject(NotificationService).showError).not.toHaveBeenCalled();
      expect(fixture.nativeElement.textContent).toContain('temporarily unavailable');
      expect(fixture.nativeElement.textContent).not.toContain('Resume saved checkout');
      expect(fixture.nativeElement.querySelector('fieldset').disabled).toBe(true);
      expect(fixture.nativeElement.querySelector('.payment-fields').closest('[hidden]')).toBeNull();
      expect(fixture.nativeElement.querySelector('button[mat-raised-button]').disabled).toBe(true);
      expect(component.cardNumber!.update).toHaveBeenLastCalledWith(expect.objectContaining({disabled:true}));
      await component.submitOrder();
      component.checkAvailability();
      http.expectOne(r => r.url.endsWith('/checkout/availability')).flush({canStart:true});
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
      expect(component.isActivatedSubmitButton()).toBe(false);
      expect(component.cardNumber!.mount).toHaveBeenCalledOnce();
      expect(component.cardNumber!.update).toHaveBeenLastCalledWith(expect.objectContaining({disabled:false}));
      expect(start.request.body.purchase.requestKey).toBe(quoteKey);
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ requestKey: quoteKey, checkoutId: null, quoted: true });
      expect(localStorage.getItem(legacyKey)).toBeNull();
      expect(stripe.confirmCardPayment).not.toHaveBeenCalled();
      http.verify();
    } finally { fixture.destroy(); localStorage.removeItem(key); localStorage.removeItem(legacyKey); }
  });

  it('keeps saved status readable during a pause even if a Ready response arrives later', async () => {
    const {fixture, component, service, router} = render({
      availability: () => of({canStart:false}), retainedStatus: () => of(ready), resumeSavedCheckout: vi.fn()
    });
    try {
      await vi.advanceTimersByTimeAsync(2100);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('temporarily unavailable');
      expect(fixture.nativeElement.textContent).toContain('Check saved status');
      expect(fixture.nativeElement.textContent).not.toContain('ready for payment');
      service.status.mockReturnValue(of({...ready, state:'PaymentVerified'}));
      await component.resumeSavedCheckout();
      expect(service.resumeSavedCheckout).not.toHaveBeenCalled();
      expect(service.status).toHaveBeenCalledWith(ready.id);
      expect(router.navigate).toHaveBeenCalledWith(['checkout/success'], {queryParams:{checkout:ready.id}});
      expect(component.paymentFieldsDisabled()).toBe(true);
      expect(stripe.confirmCardPayment).not.toHaveBeenCalled();
    } finally { fixture.destroy(); }
  });

  it('blocks further attempts when confirmation is paused after a successful start', async () => {
    const {fixture, component, service} = render({
      confirmation: vi.fn().mockReturnValue(throwError(() => ({error:{code:'fulfillment_release_not_ready'}}))),
      resumeSavedCheckout: vi.fn()
    });
    try {
      await component.submitOrder();
      await component.submitOrder();
      await component.resumeSavedCheckout();
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Check availability');
      expect(service.prepareCheckout).toHaveBeenCalledOnce();
      expect(service.confirmation).toHaveBeenCalledOnce();
      expect(service.resumeSavedCheckout).not.toHaveBeenCalled();
      expect(stripe.confirmCardPayment).not.toHaveBeenCalled();
    } finally { fixture.destroy(); }
  });

  it('renders paused starts without confirmation',async()=>{
    const {fixture,component}=render({prepareCheckout:vi.fn().mockReturnValue(throwError(()=>({error:{code:'checkout_paused'}})))});
    await component.submitOrder();fixture.detectChanges();expect(fixture.nativeElement.textContent).toContain('temporarily unavailable');expect(stripe.confirmCardPayment).not.toHaveBeenCalled();fixture.destroy();
  });
  it('restores status on reload without automatically charging',()=>{
    const {fixture,service}=render({retainedStatus:vi.fn().mockReturnValue(of({...ready,state:'ReviewRequired'}))});
    expect(service.retainedStatus).toHaveBeenCalled();expect(fixture.nativeElement.textContent).toContain('needs review');expect(stripe.confirmCardPayment).not.toHaveBeenCalled();fixture.destroy();
  });
  it('retains uncertainty and exposes no secret after server error',async()=>{
    const {fixture,component}=render({confirmation:vi.fn().mockReturnValue(throwError(()=>new Error('offline')))});
    await component.submitOrder();fixture.detectChanges();expect(fixture.nativeElement.textContent).toContain('status is uncertain');expect(fixture.nativeElement.textContent).not.toContain('synthetic-secret');expect(stripe.confirmCardPayment).not.toHaveBeenCalled();fixture.destroy();
  });
  it('observes server verification beyond the first thirty seconds',async()=>{
    const status=vi.fn().mockImplementation(()=>of(status.mock.calls.length>21?{...ready,state:'PaymentVerified'}:ready));
    const {fixture,component,router}=render({status});
    try {
      await component.submitOrder();await vi.advanceTimersByTimeAsync(46000);
      expect(router.navigate).toHaveBeenCalledWith(['checkout/success'],{queryParams:{checkout:ready.id}});
      expect(stripe.confirmCardPayment).toHaveBeenCalledOnce();
    } finally { fixture.destroy(); }
  });
  it('keeps submitted payment pending without another confirmation or paid claim',async()=>{
    const {fixture,component,service,router}=render();
    try {
      await component.submitOrder();await vi.advanceTimersByTimeAsync(2000);fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[role=status]').textContent).toContain('Waiting for server confirmation');
      expect(fixture.nativeElement.querySelector('button[mat-raised-button]').disabled).toBe(true);
      await component.submitOrder();expect(service.prepareCheckout).toHaveBeenCalledOnce();
      expect(stripe.confirmCardPayment).toHaveBeenCalledOnce();expect(router.navigate).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(130000);const calls=service.status.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60000);expect(service.status).toHaveBeenCalledTimes(calls);
      expect(fixture.nativeElement.textContent).toContain('Resume saved checkout');
    } finally { fixture.destroy(); }
  });
  it('keeps verification pending across a stale Ready poll and resumes status checks without paying again', async () => {
    const {fixture, component, service, router} = render({
      confirmation: vi.fn().mockReturnValue(of({checkout: {...ready, state: 'Verifying'}, clientSecret: null})),
      resumeSavedCheckout: vi.fn().mockReturnValue(of(ready))
    });
    try {
      await component.submitOrder();
      await vi.advanceTimersByTimeAsync(125000);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Waiting for server confirmation');
      expect(fixture.nativeElement.textContent).not.toContain('Cancel saved checkout');
      expect(fixture.nativeElement.querySelector('button[mat-raised-button]').disabled).toBe(true);
      await component.submitOrder();
      expect(service.confirmation).toHaveBeenCalledOnce();
      expect(stripe.confirmCardPayment).not.toHaveBeenCalled();
      service.status.mockReturnValue(of({...ready, state: 'PaymentVerified'}));
      await component.resumeSavedCheckout();
      await vi.advanceTimersByTimeAsync(2100);
      expect(router.navigate).toHaveBeenCalledWith(['checkout/success'], {queryParams: {checkout: ready.id}});
      expect(service.prepareCheckout).toHaveBeenCalledOnce();
    } finally { fixture.destroy(); }
  });

  it('keeps a reviewed payment visible and blocks cancellation after reload', async () => {
    const {fixture, component, service} = render({
      retainedStatus: vi.fn().mockReturnValue(of({...ready, state: 'ReviewRequired'})),
      cancelSavedCheckout: vi.fn().mockReturnValue(of({...ready, state: 'Cancelled'}))
    });
    try {
      expect(fixture.nativeElement.textContent).not.toContain('Cancel saved checkout');
      await component.cancelSavedCheckout();
      expect(service.cancelSavedCheckout).not.toHaveBeenCalled();
      expect(component.checkout()?.state).toBe('ReviewRequired');
    } finally { fixture.destroy(); }
  });

  it('keeps pending cancellation visible and blocks stale payment actions', async () => {
    const status = new Subject<any>();
    const {fixture, component, service} = render({
      retainedStatus: vi.fn().mockReturnValue(of({...ready, state:'CancelPending'})),
      status: vi.fn().mockReturnValue(status),
      cancelSavedCheckout: vi.fn()
    });
    try {
      await vi.advanceTimersByTimeAsync(0);
      status.next(ready);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Cancellation pending');
      expect(component.canCancel()).toBe(false);
      expect(component.isActivatedSubmitButton()).toBe(true);
      await component.cancelSavedCheckout();
      expect(service.cancelSavedCheckout).not.toHaveBeenCalled();
    } finally { fixture.destroy(); }
  });

  it.each(['ReviewRequired', 'Verifying', 'PaymentVerified', 'Expired', 'Cancelled', 'CancelPending'])(
    'does not use a delayed confirmation secret after a poll reports %s', async state => {
      const retained = new Subject<any>();
      const poll = new Subject<any>();
      const reply = new Subject<any>();
      const {fixture, component, service} = render({
        retainedStatus: vi.fn().mockReturnValue(retained),
        status: vi.fn().mockReturnValue(poll),
        confirmation: vi.fn().mockReturnValue(reply)
      });
      try {
        retained.next(ready);
        await vi.advanceTimersByTimeAsync(0);
        const pending = component.submitOrder();
        await vi.advanceTimersByTimeAsync(0);
        expect(service.confirmation).toHaveBeenCalledOnce();
        poll.next({...ready, state});
        reply.next({checkout: ready, clientSecret: 'stale-test-secret'});
        reply.complete();
        await pending;
        expect(stripe.confirmCardPayment).not.toHaveBeenCalled();
        expect(component.checkout()?.state).toBe(state);
        expect(component.isActivatedSubmitButton()).toBe(true);
        // An expired purchase can still be cleared through cancellation.
        expect(component.canCancel()).toBe(state === 'Expired');
      } finally { fixture.destroy(); }
    }
  );

  it('does not replace a verified status with an earlier resume response', async () => {
    const retained = new Subject<any>();
    const poll = new Subject<any>();
    const resume = new Subject<any>();
    const {fixture, component, router, service} = render({
      retainedStatus: vi.fn().mockReturnValue(retained),
      status: vi.fn().mockReturnValue(poll),
      resumeSavedCheckout: vi.fn().mockReturnValue(resume)
    });
    try {
      retained.next(ready);
      await vi.advanceTimersByTimeAsync(0);
      const pending = component.resumeSavedCheckout();
      poll.next({...ready, state: 'PaymentVerified'});
      resume.next(ready);
      resume.complete();
      await pending;
      await vi.advanceTimersByTimeAsync(2100);
      expect(component.checkout()?.state).toBe('PaymentVerified');
      expect(component.canCancel()).toBe(false);
      expect(router.navigate).toHaveBeenCalledOnce();
      expect(service.status).toHaveBeenCalledOnce();
    } finally { fixture.destroy(); }
  });

  it('submits the two current coats once after a rejected earlier request without a checkout ID', async () => {
    const oldRequestKey = '51000000-0001-4111-8111-000000000003';
    const original = {basketId: 'old', deliveryMethodId: 1, lines: [{productId: 5, quantity: 1}],
      shipToAddress: {firstName:'Test', lastName:'Buyer', street:'Road', city:'Test', state:'Test', zipCode:'10000'}};
    localStorage.setItem(legacyKey, JSON.stringify({requestKey:oldRequestKey, fingerprint:JSON.stringify(original), checkoutId:null}));
    const {fixture, component} = render({}, true);
    const http = TestBed.inject(HttpTestingController);
    try {
      http.expectOne(r => r.url.endsWith('/checkout/availability')).flush({canStart:true});
      http.expectOne(r => r.url.endsWith('/checkout/payment-configuration')).flush({publishableKey:'pk_test_deployment'});
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
      const submit = fixture.nativeElement.querySelector('button[mat-raised-button]');
      expect(submit.disabled).toBe(false);
      submit.click();
      await vi.advanceTimersByTimeAsync(0);
      const lookup = http.expectOne(r => r.method === 'GET' && r.url.endsWith('/checkout/by-request/' + oldRequestKey));
      expect(lookup.request.body).toBeNull();
      expect(localStorage.getItem(legacyKey)).toBeNull();
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ requestKey: oldRequestKey, checkoutId: null, quoted: false });
      lookup.flush({found:false});
      await vi.advanceTimersByTimeAsync(0);
      const start = http.expectOne(r => r.url.endsWith('/checkout/quoted'));
      expect(start.request.body.purchase.requestKey).toBe(quoteKey);
      expect(start.request.body.purchase.lines).toEqual([
        {productId:36,productVariantId:37,quantity:1}, {productId:40,productVariantId:41,quantity:1}
      ]);
      const checkout = {...ready, shippingQuoteId:'quote', subtotal:7600, shipping:5, total:7605};
      start.flush(checkout);
      await vi.advanceTimersByTimeAsync(0);
      http.expectOne(r => r.url.endsWith('/checkout/' + checkout.id + '/confirmation')).flush({checkout, clientSecret:'synthetic'});
      await vi.advanceTimersByTimeAsync(5);
      http.expectOne(r => r.url.endsWith('/checkout/' + checkout.id)).flush({...checkout, state:'Verifying'});
      expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ requestKey: quoteKey, checkoutId: checkout.id, quoted: true });
      expect(stripe.confirmCardPayment).toHaveBeenCalledOnce();
      expect(component.checkout()?.total).toBe(7605);
      expect(component.checkout()?.state).toBe('Verifying');
      expect(component.statusMessage()).not.toContain('purchase changed');
      expect(component.isActivatedSubmitButton()).toBe(true);
      http.verify();
    } finally { fixture.destroy(); localStorage.removeItem(key); localStorage.removeItem(legacyKey); }
  });

  it('offers a retry instead of replaying the old basket when its lookup is unavailable', async () => {
    const {fixture, component, service} = render({
      prepareCheckout: vi.fn().mockReturnValue(throwError(() => ({error:{code:'checkout_lookup_unavailable'}})))
    });
    try {
      await component.submitOrder();
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Retry Submit order');
      expect(fixture.nativeElement.textContent).not.toContain('Resume saved checkout');
      expect(service.confirmation).not.toHaveBeenCalled();
      expect(stripe.confirmCardPayment).not.toHaveBeenCalled();
    } finally { fixture.destroy(); }
  });

  it('shows the recovered saved checkout and a working cancellation before another purchase', async () => {
    const {fixture, component, service} = render({
      prepareCheckout: vi.fn().mockReturnValue(throwError(() => ({
        error: {code: 'checkout_input_changed'}, savedCheckout: ready
      }))),
      cancelSavedCheckout: vi.fn().mockReturnValue(of({...ready, state: 'Cancelled'}))
    });
    try {
      await component.submitOrder();
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(2100);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('different checkout');
      expect(fixture.nativeElement.textContent).toContain('Saved total');
      expect(fixture.nativeElement.textContent).toContain('Cancel saved checkout');
      expect(service.confirmation).not.toHaveBeenCalled();
      expect(stripe.confirmCardPayment).not.toHaveBeenCalled();
      await component.cancelSavedCheckout();
      expect(service.cancelSavedCheckout).toHaveBeenCalledWith(ready.id);
      expect(component.checkout()).toBeNull();
      expect(component.isActivatedSubmitButton()).toBe(false);
    } finally { fixture.destroy(); }
  });

  it('mounts card fields when asynchronously loaded Stripe.js becomes ready',async()=>{
    vi.stubGlobal('Stripe',undefined);
    const {fixture,component}=render();
    try {
      expect(component.cardNumber).toBeUndefined();
      vi.stubGlobal('Stripe',function(){return stripe;});await vi.advanceTimersByTimeAsync(200);
      expect(component.cardNumber).toBeDefined();expect(component.cardNumber!.mount).toHaveBeenCalledOnce();
    } finally {fixture.destroy();}
  });
  it('does not mount deferred card fields after the checkout is destroyed',async()=>{
    vi.stubGlobal('Stripe',undefined);
    const {fixture,component}=render();fixture.destroy();
    vi.stubGlobal('Stripe',function(){return stripe;});await vi.advanceTimersByTimeAsync(40000);
    expect(component.cardNumber).toBeUndefined();
  });
  it('navigates only when server status is PaymentVerified',async()=>{
    const {fixture,component,router}=render({status:vi.fn().mockReturnValue(of({...ready,state:'PaymentVerified'}))});
    await component.submitOrder();await vi.advanceTimersByTimeAsync(0);expect(router.navigate).toHaveBeenCalledWith(['checkout/success'],{queryParams:{checkout:ready.id}});fixture.destroy();
  });
});
