import { Component, input, signal } from '@angular/core';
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
import { CheckoutAddress, CheckoutComponent, CheckoutForm } from '../checkout.component';
import { CheckoutPaymentComponent } from '../checkout-payment/checkout-payment.component';
import { CheckoutReviewComponent } from '../checkout-review/checkout-review.component';

@Component({ selector: 'app-checkout-payment', template: '' })
class PaymentStub {
  readonly checkoutForm = input.required<CheckoutForm>();
}

@Component({ selector: 'app-checkout-review', template: '' })
class ReviewStub {
  readonly appStepper = input.required<MatStepper>();
}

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
    id: 'synthetic-quote', service: 'standard', ruleVersion: 'synthetic-rule', currency: 'eur',
    subtotal: 84, shipping: 6.25, total: 90.25, expiresAt: '2026-10-23T06:10:00.000Z',
  };
  let fixture: ComponentFixture<CheckoutComponent>;
  let http: HttpTestingController;
  let basket: BehaviorSubject<IBasket>;
  let stepper: MatStepper;
  let host: HTMLElement;
  const setShippingPrice = vi.fn();
  const handleError = vi.fn();
  const quoteUrl = (request: { url: string }) => request.url.endsWith('/checkout/shipping-quotes');

  function synchronize(): void {
    fixture.detectChanges();
    TestBed.tick();
    fixture.detectChanges();
  }

  function openDelivery(): void {
    stepper.selectedIndex = 1;
    synchronize();
  }

  const status = () => host.querySelector('app-checkout-shipping-quote [role="status"]')?.textContent?.trim() ?? '';
  const checkAgain = () => host.querySelector<HTMLButtonElement>('app-checkout-shipping-quote button')!;
  const review = () => host.querySelector<HTMLButtonElement>('app-checkout-delivery button[cdkStepperNext]')!;
  const request = () => http.expectOne(quoteUrl);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-23T06:00:00.000Z'));
    setShippingPrice.mockClear();
    handleError.mockClear();
    basket = new BehaviorSubject(initialBasket);
    TestBed.configureTestingModule({
      imports: [CheckoutComponent],
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])), provideHttpClientTesting(), provideRouter([]),
        { provide: AccountService, useValue: { isLoggedIn: () => true, getUserAddress: () => of(address) } },
        { provide: BasketService, useValue: {
          basket$: basket, basketTotal$: of({ shipping: 8.5, subtotal: 345, total: 353.5 }),
          getCurrentBasketValue: () => basket.value, setShippingPrice,
        } },
        { provide: ShopCurrencyService, useValue: { currency: signal('usd') } },
        { provide: TranslationService, useValue: { translate: (key: string) => key } },
        { provide: NotificationService, useValue: {} },
        { provide: ErrorService, useValue: { handleError } },
      ],
    }).overrideComponent(CheckoutComponent, {
      remove: { imports: [CheckoutPaymentComponent, CheckoutReviewComponent] },
      add: { imports: [PaymentStub, ReviewStub] },
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CheckoutComponent);
    synchronize();
    http.expectOne(r => r.url.endsWith('/orders/deliveryMethods')).flush([
      { id: 1, shortName: 'Existing option', deliveryTime: 'Test', description: 'Test', price: 8.5 },
    ]);
    host = fixture.nativeElement as HTMLElement;
    stepper = fixture.debugElement.query(By.directive(MatStepper)).componentInstance;
  });

  afterEach(() => {
    fixture.destroy();
    http.verify();
    vi.useRealTimers();
  });

  it('requests server terms only on Delivery and leaves the existing price and Review action intact', () => {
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
    expect(review().disabled).toBe(false);
    pending.flush(ready);
    synchronize();

    expect(status()).toContain('€6.25');
    expect(host.querySelector('app-checkout-shipping-quote')?.textContent).toContain(text.CheckoutPrice);
    expect(host.querySelector('app-order-totals')?.textContent).toContain('$8.50');
    expect(setShippingPrice).not.toHaveBeenCalled();
    review().click();
    synchronize();
    expect(stepper.selectedIndex).toBe(2);
    expect(host.querySelector('app-checkout-shipping-quote')).toBeNull();
  });

  it('replaces unavailable with a fresh preview and keeps the global error handler quiet', () => {
    openDelivery();
    request().flush({ code: 'shipping_quotes_unavailable' }, { status: 503, statusText: 'Service Unavailable' });
    synchronize();
    expect(status()).toBe(text.Unavailable);
    expect(review().disabled).toBe(false);
    expect(handleError).not.toHaveBeenCalled();
    checkAgain().click();
    synchronize();
    expect(status()).toBe(text.Loading);
    request().flush({ ...ready, shipping: 0, total: ready.subtotal });
    synchronize();
    expect(status()).toBe(text.Free);
  });

  it('expires the displayed offer at the deadline and asks the server again on refresh', () => {
    openDelivery();
    request().flush({ ...ready, expiresAt: new Date(Date.now() + 1000).toISOString() });
    synchronize();
    expect(status()).toContain('6.25');
    vi.advanceTimersByTime(1000);
    synchronize();
    expect(status()).toBe(text.Expired);
    expect(review().disabled).toBe(false);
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
    third.flush(ready);
    synchronize();
    expect(status()).toContain('6.25');

    basket.next({ ...changed, items: [{ ...changed.items[0], price: 89 }, changed.items[1]] });
    synchronize();
    expect(status()).toBe(text.Loading);
    request().flush({ ...ready, shipping: 4.5 });
    synchronize();
    expect(status()).toContain('€4.50');
  });

  it.each(['', 'AT'])('leaves legacy delivery usable with country %j', countryCode => {
    fixture.componentInstance.checkoutModel.update(model => ({ ...model, address: { ...address, countryCode } }));
    openDelivery();
    expect(status()).toBe(text.Unavailable);
    http.expectNone(quoteUrl);
    expect(review().disabled).toBe(false);
  });
});
