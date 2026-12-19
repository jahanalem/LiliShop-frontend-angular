import { TestBed } from '@angular/core/testing';
import { CdkStepper } from '@angular/cdk/stepper';
import { signal } from '@angular/core';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { CheckoutShipping } from '../checkout-shipping';
import { CheckoutDeliveryComponent } from './checkout-delivery.component';

describe('Standard Delivery', () => {
  it.each(['loading', 'unavailable', 'expired'])('blocks Review when the quote is %s', kind => {
    const next = vi.fn();
    const text = TranslationKeys.Checkout.ShippingQuote;
    TestBed.configureTestingModule({
      imports: [CheckoutDeliveryComponent],
      providers: [
        { provide: CdkStepper, useValue: { next } },
        { provide: CheckoutShipping, useValue: {
          input: signal(null), saved: signal(null), separateFrom: signal(null), state: signal({ kind }), unsupportedDestination: signal(false),
        } },
        { provide: CheckoutService, useValue: {} },
        { provide: TranslationService, useValue: { translate: (key: string) => key } },
      ],
    });
    const fixture = TestBed.createComponent(CheckoutDeliveryComponent);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('h4')?.textContent).toContain(text.StandardDelivery);
    expect(host.querySelector('mat-radio-group, input[type=radio]')).toBeNull();
    expect(host.textContent).not.toMatch(/UPS[123]|FREE/);
    const review = host.querySelector<HTMLButtonElement>('button[cdkStepperNext]')!;
    expect(review.disabled).toBe(true);
    review.click();
    expect(next).not.toHaveBeenCalled();
  });
});
