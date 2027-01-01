import { ShopCurrencyService } from 'src/app/core/services/shop-currency.service';
import { OrderTotalsComponent } from 'src/app/shared/components/order-totals/order-totals.component';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal, viewChild } from '@angular/core';
import { form, required, validate } from '@angular/forms/signals';
import { catchError, forkJoin, of } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AddressBookService } from 'src/app/core/services/address-book.service';
import type { SavedAddress } from 'src/app/shared/models/saved-address';
import { emptyAddress, sameBilling, validAddress } from 'src/app/shared/models/purchase-address';
import { AccountService } from 'src/app/core/services/account.service';
import { BasketService } from 'src/app/core/services/basket.service';
import { IAddress } from 'src/app/shared/models/address';
import { isValidDeliveryCountryCode } from 'src/app/shared/models/delivery-country';
import { IBasketTotals } from 'src/app/shared/models/basket';
import { MatStepperModule } from '@angular/material/stepper';

import { CheckoutShipping } from './checkout-shipping';
import { PurchaseAddressComponent } from './purchase-address.component';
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
  payment: { nameOnCard: string };
}

@Component({
  selector: 'app-checkout',
  templateUrl: './checkout.component.html',
  styleUrls: ['./checkout.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  providers: [CheckoutShipping],
  imports: [TranslatePipe, MatStepperModule, CheckoutAddressComponent, CheckoutDeliveryComponent, CheckoutReviewComponent, CheckoutPaymentComponent, OrderTotalsComponent, MatCardModule, MatButtonModule, PurchaseAddressComponent]
})
export class CheckoutComponent {
  readonly shopCurrency = inject(ShopCurrencyService);
  readonly shipping = inject(CheckoutShipping);
  protected readonly TranslationKeys = TranslationKeys;

  basketTotals = signal<IBasketTotals | null>(null);

  private accountService = inject(AccountService);
  private readonly addressBook = inject(AddressBookService);
  private readonly destroy = inject(DestroyRef);
  private addressRequest?: import('rxjs').Subscription;
  private principal?: string | null;
  readonly savedAddresses = signal<SavedAddress[]>([]);
  readonly hasAddressBookEntries = signal(false);
  readonly addressBookText = TranslationKeys.AddressBook;
  private basketService = inject(BasketService);
  private translationService = inject(TranslationService);
  private readonly payment = viewChild(CheckoutPaymentComponent);

  // The whole checkout is one signal model; its shape is the form's shape.
  readonly checkoutModel = signal<CheckoutData>({
    address: { firstName: '', lastName: '', street: '', city: '', state: '', zipCode: '', countryCode: '' },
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

    required(path.payment.nameOnCard, {
      message: () => this.translationService.translate(TranslationKeys.Validation.Required,
        [this.payment()?.billingLabel() ?? this.translationService.translate(TranslationKeys.Checkout.NameOnCard)])
    });
  });

  /** Reactive, localized "The {field} is required." message — re-evaluates when translations load. */
  private requiredMessage(labelKey: string): () => string {
    return () => this.translationService.translate(
      TranslationKeys.Validation.Required,
      [this.translationService.translate(labelKey)]);
  }

  constructor() {
    effect(() => this.shipping.address.set(this.checkoutModel().address));
    this.accountService.currentUser$.pipe(takeUntilDestroyed()).subscribe(user => {
      const current = user?.token ? JSON.stringify([user.id ?? user.email, user.role]) : null;
      if (current === this.principal) return;
      this.addressRequest?.unsubscribe();
      const initial = this.principal === undefined;
      this.principal = current;
      if (!initial || !current) {
        this.savedAddresses.set([]);
        this.hasAddressBookEntries.set(false);
        this.checkoutForm().reset({
          address: { ...emptyAddress(), countryCode: '' }, payment: { nameOnCard: '' }
        });
        this.shipping.resetOwner(!!current);
      }
      if (current) this.loadUserAddress(true);
    });
    // The accepted snapshot outranks today's defaults, whichever read finishes
    // first. Once the buyer has advanced, preserve the reviewed address and let
    // the existing mismatch guard block payment for different accepted terms.
    this.shipping.restoredStatus$.pipe(takeUntilDestroyed()).subscribe(view => {
      const saved = this.shipping.saved();
      if (!view || !saved || view.id !== saved.view.id || !this.principal || this.shipping.visited() ||
          this.accountService.isSessionCurrent?.() === false || this.checkoutForm.address().dirty()) return;
      this.setShipping(saved.input.shipToAddress);
    });
    this.basketService.basketTotal$.pipe(takeUntilDestroyed()).subscribe(totals => this.basketTotals.set(totals));
  }

  private setShipping(address: IAddress) {
    this.checkoutModel.update(model => ({ ...model, address: { ...address, countryCode: address.countryCode ?? '' } }));
  }

  private loadUserAddress(initial: boolean) {
    this.addressRequest?.unsubscribe();
    const principal = this.principal;
    const shippingBefore = this.checkoutModel().address;
    const billingBefore = this.shipping.billing();
    this.addressRequest = forkJoin({
      saved: this.addressBook.list().pipe(catchError(() => of(null))),
      legacy: this.accountService.getUserAddress().pipe(catchError(() => of(null))),
    }).pipe(takeUntilDestroyed(this.destroy)).subscribe(({ saved, legacy }) => {
      if (!principal || principal !== this.principal || this.accountService.isSessionCurrent?.() === false) return;
      const addresses = Array.isArray(saved) ? saved.filter(row => validAddress(row.address)) : [];
      this.savedAddresses.set(addresses);
      this.hasAddressBookEntries.set(Array.isArray(saved) && saved.length > 0);
      if (!initial || this.shipping.saved()) return;
      if (this.checkoutModel().address === shippingBefore && !this.checkoutForm.address().dirty()) {
        const shippingDefault = addresses.find(row => row.isDefaultShipping);
        if (shippingDefault) {
          this.shipping.shippingSelection.set(shippingDefault);
          this.setShipping(shippingDefault.address);
        }
        else if (legacy && typeof legacy.street === 'string') this.setShipping(legacy);
      }
      if (this.shipping.billing() === billingBefore && billingBefore == null) {
        const billingDefault = addresses.find(row => row.isDefaultBilling);
        if (billingDefault && !sameBilling(this.checkoutModel().address, billingDefault.address))
          this.selectBilling(String(billingDefault.id));
      }
    });
  }

  protected selectShipping(value: string) {
    if (this.shipping.saved()) return;
    const row = this.savedAddresses().find(address => String(address.id) === value) ?? null;
    this.shipping.shippingSelection.set(row);
    if (row) {
      this.setShipping(row.address);
      this.checkoutForm.address().markAsDirty();
    }
  }

  protected selectBilling(value: string) {
    if (this.shipping.saved()) return;
    const row = this.savedAddresses().find(address => String(address.id) === value) ?? null;
    this.shipping.billingSelection.set(row);
    if (row) this.shipping.billing.set({ ...row.address });
  }

  protected refreshSavedAddresses() {
    if (this.shipping.saved()) return;
    if (this.shipping.shippingSelection()) this.setShipping(emptyAddress());
    if (this.shipping.billingSelection()) this.shipping.billing.set(null);
    this.shipping.shippingSelection.set(null);
    this.shipping.billingSelection.set(null);
    this.shipping.savedAddressChanged.set(false);
    this.loadUserAddress(false);
  }

  protected selectedValue(kind: 'shipping' | 'billing'): number | null {
    const row = kind === 'shipping' ? this.shipping.shippingSelection() : this.shipping.billingSelection();
    const address = kind === 'shipping' ? this.checkoutModel().address : this.shipping.billing();
    return row && sameBilling(row.address, address) ? row.id : null;
  }


}

/**
 * The exact type of the checkout form tree, inferred from `form()` above.
 * Children take this so that `checkoutForm().address.firstName` navigation
 * type-checks — a hand-written `Field<CheckoutData>` does not expose child fields.
 */
export type CheckoutForm = CheckoutComponent['checkoutForm'];
