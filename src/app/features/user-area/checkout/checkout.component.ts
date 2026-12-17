import { ShopCurrencyService } from 'src/app/core/services/shop-currency.service';
import { OrderTotalsComponent } from 'src/app/shared/components/order-totals/order-totals.component';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { ChangeDetectionStrategy, Component, effect, inject, OnInit, signal } from '@angular/core';
import { form, required, validate } from '@angular/forms/signals';
import { catchError, of, tap } from 'rxjs';
import { AccountService } from 'src/app/core/services/account.service';
import { BasketService } from 'src/app/core/services/basket.service';
import { IAddress } from 'src/app/shared/models/address';
import { isValidDeliveryCountryCode } from 'src/app/shared/models/delivery-country';
import { IBasketTotals } from 'src/app/shared/models/basket';
import { IDeliveryMethod } from 'src/app/shared/models/deliveryMethod';
import { MatStepperModule } from '@angular/material/stepper';

import { CheckoutShipping } from './checkout-shipping';
import { CheckoutAddressComponent } from './checkout-address/checkout-address.component';
import { CheckoutDeliveryComponent } from './checkout-delivery/checkout-delivery.component';
import { CheckoutReviewComponent } from './checkout-review/checkout-review.component';
import { CheckoutPaymentComponent } from './checkout-payment/checkout-payment.component';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { TranslationService } from 'src/app/core/i18n/translation.service';

export interface CheckoutAddress {
  firstName: string;
  lastName: string;
  street: string;
  city: string;
  state: string;
  zipCode: string;
  countryCode: string;
}

export interface CheckoutData {
  address: CheckoutAddress;
  delivery: { deliveryMethod: number | null };
  payment: { nameOnCard: string };
}

@Component({
  selector: 'app-checkout',
  templateUrl: './checkout.component.html',
  styleUrls: ['./checkout.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  providers: [CheckoutShipping],
  imports: [TranslatePipe, MatStepperModule, CheckoutAddressComponent, CheckoutDeliveryComponent, CheckoutReviewComponent, CheckoutPaymentComponent, OrderTotalsComponent, MatCardModule, MatButtonModule]
})
export class CheckoutComponent implements OnInit {
  readonly shopCurrency = inject(ShopCurrencyService);
  readonly shipping = inject(CheckoutShipping);
  protected readonly TranslationKeys = TranslationKeys;

  basketTotals = signal<IBasketTotals | null>(null);

  private accountService = inject(AccountService);
  private basketService = inject(BasketService);
  private translationService = inject(TranslationService);

  // The whole checkout is one signal model; its shape is the form's shape.
  readonly checkoutModel = signal<CheckoutData>({
    address: { firstName: '', lastName: '', street: '', city: '', state: '', zipCode: '', countryCode: '' },
    delivery: { deliveryMethod: null },
    payment: { nameOnCard: '' },
  });

  // Messages are reactive functions, so they are always rendered in the current language.
  // The label keys match the ones the templates use for the same fields.
  readonly checkoutForm = form(this.checkoutModel, (path) => {
    required(path.address.firstName, { message: this.requiredMessage(TranslationKeys.Checkout.FirstName) });
    required(path.address.lastName, { message: this.requiredMessage(TranslationKeys.Checkout.LastName) });
    required(path.address.street, { message: this.requiredMessage(TranslationKeys.Checkout.Street) });
    required(path.address.city, { message: this.requiredMessage(TranslationKeys.Checkout.City) });
    required(path.address.state, { message: this.requiredMessage(TranslationKeys.Checkout.State) });
    required(path.address.zipCode, { message: this.requiredMessage(TranslationKeys.Checkout.ZipCode) });
    validate(path.address.countryCode, ({ value }) => isValidDeliveryCountryCode(value()) ? null : {
      kind: 'countryCode',
      message: this.translationService.translate(TranslationKeys.Checkout.InvalidCountryCode)
    });

    required(path.delivery.deliveryMethod, {
      message: () => this.translationService.translate(TranslationKeys.Checkout.ChooseDelivery),
    });

    required(path.payment.nameOnCard, { message: this.requiredMessage(TranslationKeys.Checkout.NameOnCard) });
  });

  /** Reactive, localized "The {field} is required." message — re-evaluates when translations load. */
  private requiredMessage(labelKey: string): () => string {
    return () => this.translationService.translate(
      TranslationKeys.Validation.Required,
      [this.translationService.translate(labelKey)]);
  }

  constructor() {
    effect(() => this.shipping.address.set(this.checkoutModel().address));
  }

  ngOnInit(): void {
    this.loadUserAddress();
    this.loadDeliveryMethodValue();
    this.basketService.basketTotal$.subscribe((totals) => this.basketTotals.set(totals));
  }

  private loadUserAddress(): void {
    this.accountService
      .getUserAddress()
      .pipe(
        tap((address: IAddress) => {
          if (address) {
            // Map explicit fields only, so unknown server keys don't leak into the model.
            this.checkoutModel.update((m) => ({
              ...m,
              address: {
                firstName: address.firstName ?? '',
                lastName: address.lastName ?? '',
                street: address.street ?? '',
                city: address.city ?? '',
                state: address.state ?? '',
                zipCode: address.zipCode ?? '',
                countryCode: address.countryCode ?? '',
              },
            }));
          }
        }),
        catchError((error: any) => {
          console.error(error);
          return of();
        }),
      )
      .subscribe();
  }

  private loadDeliveryMethodValue(): void {
    const basket = this.basketService.getCurrentBasketValue();
    if (basket?.deliveryMethodId != null) {
      this.checkoutModel.update((m) => ({
        ...m,
        delivery: { deliveryMethod: basket.deliveryMethodId! },
      }));
    }
  }

  /** Called by the delivery child; the parent owns the model and writes the choice. */
  onDeliveryMethodSelected(method: IDeliveryMethod): void {
    this.checkoutModel.update((m) => ({
      ...m,
      delivery: { deliveryMethod: method.id },
    }));
  }
}

/**
 * The exact type of the checkout form tree, inferred from `form()` above.
 * Children take this so that `checkoutForm().address.firstName` navigation
 * type-checks — a hand-written `Field<CheckoutData>` does not expose child fields.
 */
export type CheckoutForm = CheckoutComponent['checkoutForm'];