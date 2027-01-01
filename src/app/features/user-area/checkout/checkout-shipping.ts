import { Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { BehaviorSubject, catchError, combineLatest, concat, map, merge, Observable, of, ReplaySubject, startWith, Subject, switchMap, tap, timer } from 'rxjs';
import { BasketService } from 'src/app/core/services/basket.service';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { validSummary } from 'src/app/shared/models/financial-summary';
import { IAddress } from 'src/app/shared/models/address';
import { destination, sameBilling, validAddress } from 'src/app/shared/models/purchase-address';
import { IBasket } from 'src/app/shared/models/basket';
import { CheckoutInput, CheckoutView, DeliveryPlan, ShippingQuoteInput, ShippingQuoteView } from 'src/app/shared/models/checkout';
import { normalizeDeliveryCountryCode } from 'src/app/shared/models/delivery-country';

import type { SavedAddress } from 'src/app/shared/models/saved-address';

type QuoteState =
  | { kind: 'loading' | 'unavailable' | 'expired' | 'protected' }
  | { kind: 'ready'; quote: ShippingQuoteView };

const loading: QuoteState = { kind: 'loading' };
const unavailable: QuoteState = { kind: 'unavailable' };
const expired: QuoteState = { kind: 'expired' };

function cartLines(basket: IBasket) {
  return basket.items.map(item => ({
    productId: item.id, productVariantId: item.productVariantId ?? undefined, quantity: item.quantity,
  })).sort((a, b) => a.productId - b.productId || (a.productVariantId ?? 0) - (b.productVariantId ?? 0));
}

// Read the legacy decimal JSON boundary as cents without floating point multiplication or rounding.
export function cents(value: number): number {
  const match = typeof value === 'number' && /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return NaN;
  const amount = Number(match[1] + (match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(amount) ? amount : NaN;
}

// Implicit and explicit selections can resolve to one variant. Match every unit once.
export function matchesLines(quote: ShippingQuoteView, input: CheckoutInput['lines']): boolean {
  if (!Array.isArray(quote.lines) || !quote.lines.length) return false;
  if (quote.financial != null || quote.financialHash != null) {
    if (!quote.financial || !quote.financialHash || !/^[A-F0-9]{64}$/.test(quote.financialHash)
      || !validSummary(quote.financial, cents(quote.total))) return false;
  }
  const quantities = new Map<number, number>();
  for (const line of input) {
    const matches = quote.lines.filter(l => l.productId === line.productId &&
      (line.productVariantId == null || l.variantId === line.productVariantId));
    if (matches.length !== 1) return false;
    const variant = matches[0].variantId;
    quantities.set(variant, (quantities.get(variant) ?? 0) + line.quantity);
  }
  return quantities.size === quote.lines.length && quote.lines.every(l =>
    Number.isSafeInteger(l.variantId) && l.variantId > 0 && Number.isSafeInteger(l.quantity) && l.quantity > 0 &&
    quantities.get(l.variantId) === l.quantity && Number.isSafeInteger(l.unitPriceMinor) && l.unitPriceMinor >= 0)
    && quote.lines.reduce((sum, l) => sum + l.quantity * l.unitPriceMinor, 0)
      === cents(quote.subtotal) + (quote.financial?.orderDiscountMinor ?? 0);
}

// One instance per checkout page. The basket's persisted legacy tariff is never a quoted price.
@Injectable()
export class CheckoutShipping {
  private readonly checkout = inject(CheckoutService);
  private readonly baskets = inject(BasketService);
  private readonly basket = toSignal(this.baskets.basket$, { equal: () => false });
  private readonly reload = new BehaviorSubject(true);
  private readonly discardQuote = new Subject<null>();
  private readonly restored = new ReplaySubject<CheckoutView | null>(1);
  readonly restoredStatus$ = this.restored.asObservable();
  private readonly refresh = new BehaviorSubject<void>(undefined);
  private readonly selected = signal<ShippingQuoteView | null>(null);
  private readonly plan = signal<DeliveryPlan | { kind: 'loading' }>({ kind: 'loading' });
  readonly address = signal<IAddress | null>(null);
  readonly billing = signal<IAddress | null>(null);
  readonly shippingSelection = signal<SavedAddress | null>(null);
  readonly billingSelection = signal<SavedAddress | null>(null);
  readonly savedAddressChanged = signal(false);
  readonly billingValid = computed(() => !this.billing() || validAddress(this.billing()!));
  readonly visited = signal(false);
  readonly unsupportedDestination = computed(() => this.mode() === 'quoted'
    && normalizeDeliveryCountryCode(this.address()?.countryCode) !== 'DE');
  readonly cancellableId = signal<string | null>(null);
  readonly reviewedId = signal<string | null>(null);
  readonly startsPaused = signal(false);
  readonly separateFrom = signal<CheckoutView | null>(null);
  readonly mode = computed(() => this.plan().kind);
  readonly saved = computed(() => {
    const plan = this.plan();
    return plan.kind === 'saved' ? plan : null;
  });

  // A new basket ID, a changed quantity or a different address cannot distinguish a repeat payment.
  // The server also checks the resolved variants against all of this owner's protected purchases.
  readonly differentItems = computed(() => {
    const saved = this.saved();
    const basket = this.basket();
    if (!saved || !basket?.items.length || !saved.input.lines.length) return false;
    const quote = saved.input.shippingQuote;
    if (quote && !matchesLines(quote, saved.input.lines)) return false;
    const previous = quote?.lines.map(line => ({ productId: line.productId, productVariantId: line.variantId }))
      ?? saved.input.lines;
    return !basket.items.some(item => previous.some(line => line.productId === item.id &&
      (!item.productVariantId || !line.productVariantId || line.productVariantId === item.productVariantId)));
  });

  constructor() {
    this.reload.pipe(
      switchMap(active => active ? this.checkout.deliveryPlan().pipe(
        catchError(() => of({ kind: 'unavailable' } as const)),
        startWith({ kind: 'loading' } as const),
      ) : of({ kind: 'unavailable' } as const)),
      takeUntilDestroyed(),
    ).subscribe(plan => {
      if (plan.kind === 'saved') {
        this.shippingSelection.set(null);
        this.billingSelection.set(null);
        this.billing.set(plan.input.billToAddress ? { ...plan.input.billToAddress } : null);
      }
      this.plan.set(plan);
      // Delivery and Payment share one owner-scoped lookup, including after cancellation.
      if (plan.kind === 'saved') this.restored.next(plan.view);
      if (plan.kind === 'quoted' || plan.kind === 'unavailable') this.restored.next(null);
    });
  }

  private readonly request = computed(() => {
    if (!this.visited() || this.mode() !== 'quoted' || this.savedAddressChanged()) return null;
    const basket = this.basket();
    const address = this.address();
    if (!basket?.id || !basket.items.length || !address || !this.billingValid()) return null;
    const shipToAddress = destination(address);
    if (this.unsupportedDestination() || Object.values(shipToAddress).some(value => !value)) return null;

    const selectedShipping = this.shippingSelection();
    const selectedBilling = this.billingSelection();
    const shipping = selectedShipping && sameBilling(selectedShipping.address, address)
      ? { id: selectedShipping.id, revision: selectedShipping.revision } : undefined;
    const billing = selectedBilling && sameBilling(selectedBilling.address, this.billing())
      ? { id: selectedBilling.id, revision: selectedBilling.revision } : undefined;
    const input: ShippingQuoteInput = {
      ...(shipping || billing ? { addressSelection: { shipping, billing } } : {}),
      ...(this.billing() && !sameBilling(address, this.billing()) ? { billToAddress: destination(this.billing()!) } : {}),
      shipToAddress, service: 'standard', basketId: basket.id, lines: cartLines(basket),
    };
    return { input, revision: JSON.stringify([input, basket.items.map(item => item.price)]) };
  }, { equal: (a, b) => a?.revision === b?.revision });

  private readonly result = toSignal(merge(
    combineLatest([toObservable(this.request), this.refresh]).pipe(map(([request]) => request)),
    this.discardQuote,
  ).pipe(
    switchMap(request => request
      ? this.checkout.getShippingQuote(request.input).pipe(
          switchMap(quote => this.showUntilExpiry(quote, request.input)),
          tap({ error: error => {
            if (error?.error?.code === 'saved_address_changed') this.savedAddressChanged.set(true);
          }}),
          catchError(error => of<QuoteState>(error?.error?.code === 'payment_under_review' ? { kind: 'protected' } : unavailable)),
          startWith(loading),
          map(state => ({ request, state })),
        )
      : of(null)),
  ));

  readonly state = computed(() => {
    const request = this.request();
    const result = this.result();
    if (!request) return this.mode() === 'loading' ? loading : unavailable;
    return result?.request === request ? result.state : loading;
  });

  readonly offer = computed(() => {
    const state = this.state();
    return state.kind === 'ready' ? state.quote : null;
  });
  readonly amounts = computed(() => {
    const saved = this.saved();
    return saved && this.matchesSaved() ? saved.view : this.offer();
  });
  private readonly matchesSaved = computed(() => {
    const saved = this.saved();
    const basket = this.basket();
    const address = this.address();
    return !!saved && !!basket && !!address && this.matches(saved.input, basket, address);
  });
  readonly input = computed<CheckoutInput | null>(() => {
    const saved = this.saved();
    if (saved) {
      if (saved.view.state !== 'Ready' && saved.view.state !== 'Preparing') return null;
      const quote = saved.input.shippingQuote;
      if (quote && !matchesLines(quote, saved.input.lines)) return null;
      return this.matchesSaved() ? saved.input : null;
    }

    const quote = this.offer();
    const input = this.request()?.input;
    return quote && this.selected() === quote && input ? {
      ...(input.billToAddress ? { billToAddress: input.billToAddress } : {}),
      basketId: input.basketId, lines: input.lines, shipToAddress: input.shipToAddress,
      deliveryMethodId: quote.deliveryMethodId, shippingQuote: quote,
    } : null;
  });

  // Match again after asynchronous checkout and confirmation requests, including in-place cart edits.
  isCurrent(input: CheckoutInput, address: IAddress): boolean {
    const current = this.input();
    const basket = this.baskets.getCurrentBasketValue();
    if (!this.saved() && (!input.shippingQuote || Date.parse(input.shippingQuote.expiresAt) <= Date.now())) return false;
    return !!current && !!basket && this.matches(input, basket, address)
      && current.deliveryMethodId === input.deliveryMethodId
      && current.shippingQuote?.id === input.shippingQuote?.id;
  }

  private matches(input: CheckoutInput, basket: IBasket, address: IAddress): boolean {
    return input.basketId === basket.id && JSON.stringify(destination(input.shipToAddress)) === JSON.stringify(destination(address))
      && sameBilling(input.billToAddress, sameBilling(address, this.billing()) ? null : this.billing())
      && JSON.stringify(input.lines) === JSON.stringify(cartLines(basket));
  }

  accept(): void {
    const quote = this.offer();
    if (quote && Date.parse(quote.expiresAt) > Date.now()) this.selected.set(quote);
  }

  remember(input: CheckoutInput, view: CheckoutView): void {
    this.separateFrom.set(null);
    this.plan.set({ kind: 'saved', input, view });
  }

  updateStatus(view: CheckoutView): void {
    const saved = this.saved();
    if (saved?.view.id === view.id && saved.view.state !== view.state) {
      this.plan.set({ ...saved, view: { ...saved.view, state: view.state } });
    }
  }

  async separateOrder(): Promise<void> {
    const saved = this.saved();
    if (!saved || this.reviewedId() !== saved.view.id || !this.differentItems()) return;
    const available = await this.checkout.checkSeparateOrder(saved.view);
    if (this.saved() !== saved || this.reviewedId() !== saved.view.id || !this.differentItems()) return;
    this.startsPaused.set(!available);
    if (!available) return;

    this.selected.set(null);
    this.separateFrom.set(saved.view);
    this.billing.set(null);
    this.billingSelection.set(null);
    this.plan.set({ kind: 'quoted' });
    this.restored.next(null);
  }

  reloadPlan(): void {
    this.separateFrom.set(null);
    this.selected.set(null);
    this.reload.next(true);
  }

  // Cancel private reads synchronously, including any result cached for a late
  // payment subscriber. Dropping this view never cancels the accepted purchase.
  resetOwner(active: boolean): void {
    this.discardQuote.next(null);
    this.visited.set(false);
    this.address.set(null);
    this.billing.set(null);
    this.shippingSelection.set(null);
    this.billingSelection.set(null);
    this.savedAddressChanged.set(false);
    this.selected.set(null);
    this.cancellableId.set(null);
    this.reviewedId.set(null);
    this.startsPaused.set(false);
    this.separateFrom.set(null);
    this.restored.next(null);
    this.reload.next(active);
  }

  checkAgain(): void {
    // A selected offer could have started a purchase whose response never arrived.
    if (this.mode() === 'quoted' && !this.selected()) this.refresh.next();
    else this.reloadPlan();
  }

  private showUntilExpiry(quote: ShippingQuoteView, input: ShippingQuoteInput): Observable<QuoteState> {
    const remaining = Date.parse(quote.expiresAt) - Date.now();
    const money = [quote.shipping, quote.subtotal, quote.total];
    if (!quote.id || !quote.requestKey || !quote.ruleVersion || !(quote.deliveryMethodId > 0) ||
        quote.currency !== 'eur' || quote.service !== input.service || !Number.isFinite(remaining) ||
      !money.every(value => Number.isSafeInteger(cents(value))) ||
      (quote.totalMinor != null && quote.totalMinor !== cents(quote.total)) ||
        cents(quote.subtotal) + cents(quote.shipping) !== cents(quote.total) ||
        !matchesLines(quote, input.lines)) return of(unavailable);
    if (remaining <= 0) return of(expired);
    return concat(of<QuoteState>({ kind: 'ready', quote }), timer(remaining).pipe(map(() => expired)));
  }
}
