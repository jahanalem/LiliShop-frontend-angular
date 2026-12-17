import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { BehaviorSubject, catchError, combineLatest, concat, map, Observable, of, startWith, switchMap, timer } from 'rxjs';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { BasketService } from 'src/app/core/services/basket.service';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { IAddress } from 'src/app/shared/models/address';
import { ShippingQuoteInput, ShippingQuoteView } from 'src/app/shared/models/checkout';
import { normalizeDeliveryCountryCode } from 'src/app/shared/models/delivery-country';
import { MoneyPipe } from 'src/app/shared/pipes/money.pipe';

type QuoteState =
  | { kind: 'loading' | 'unavailable' | 'expired' }
  | { kind: 'ready'; quote: ShippingQuoteView };

const loading: QuoteState = { kind: 'loading' };
const unavailable: QuoteState = { kind: 'unavailable' };
const expired: QuoteState = { kind: 'expired' };

@Component({
  selector: 'app-checkout-shipping-quote',
  standalone: true,
  imports: [MatButtonModule, MoneyPipe, TranslatePipe],
  templateUrl: './checkout-shipping-quote.component.html',
  styleUrl: './checkout-shipping-quote.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CheckoutShippingQuoteComponent {
  readonly address = input.required<IAddress>();
  protected readonly text = TranslationKeys.Checkout.ShippingQuote;

  private readonly checkout = inject(CheckoutService);
  private readonly basket = toSignal(inject(BasketService).basket$);
  private readonly refresh = new BehaviorSubject<void>(undefined);

  private readonly request = computed(() => {
    const basket = this.basket();
    const address = this.address();
    const shipToAddress = {
      firstName: address.firstName.trim(),
      lastName: address.lastName.trim(),
      street: address.street.trim(),
      city: address.city.trim(),
      state: address.state.trim(),
      zipCode: address.zipCode.trim(),
      countryCode: normalizeDeliveryCountryCode(address.countryCode),
    };
    if (!basket?.items.length || shipToAddress.countryCode !== 'DE' || Object.values(shipToAddress).some(value => !value)) {
      return null;
    }

    const items = [...basket.items].sort((a, b) => a.id - b.id || (a.productVariantId ?? 0) - (b.productVariantId ?? 0));
    const input: ShippingQuoteInput = {
      shipToAddress,
      service: 'standard',
      basketId: basket.id,
      lines: items.map(item => ({
        productId: item.id,
        productVariantId: item.productVariantId,
        quantity: item.quantity,
      })),
    };
    // A changed visible basket price triggers a fresh request, with server pricing as the only authority.
    return { input, revision: JSON.stringify([input, items.map(item => item.price)]) };
  }, { equal: (a, b) => a?.revision === b?.revision });

  private readonly result = toSignal(combineLatest([toObservable(this.request), this.refresh]).pipe(
    switchMap(([request]) => request
      ? this.checkout.getShippingQuote(request.input).pipe(
          switchMap(quote => this.showUntilExpiry(quote)),
          catchError(() => of(unavailable)),
          startWith(loading),
          map(state => ({ request, state })),
        )
      : of(null)),
  ));

  protected readonly canRequest = computed(() => this.request() !== null);
  protected readonly state = computed(() => {
    const request = this.request();
    const result = this.result();
    if (!request) {
      return unavailable;
    }
    return result?.request === request ? result.state : loading;
  });

  protected refreshQuote(): void {
    this.refresh.next();
  }

  private showUntilExpiry(quote: ShippingQuoteView): Observable<QuoteState> {
    const remaining = Date.parse(quote.expiresAt) - Date.now();
    if (!Number.isFinite(remaining)) {
      return of(unavailable);
    }
    if (remaining <= 0) {
      return of(expired);
    }
    return concat(of<QuoteState>({ kind: 'ready', quote }), timer(remaining).pipe(map(() => expired)));
  }
}
