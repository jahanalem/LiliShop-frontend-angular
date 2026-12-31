import { ChangeDetectionStrategy, Component, computed, DestroyRef, HostListener, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatStepperModule } from '@angular/material/stepper';
import { RouterLink } from '@angular/router';
import { Observable, Subscription, take, timer } from 'rxjs';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { AccountService } from 'src/app/core/services/account.service';
import { BasketService } from 'src/app/core/services/basket.service';
import { OrderTotalsComponent } from 'src/app/shared/components/order-totals/order-totals.component';
import { LOCAL_STORAGE_KEYS } from 'src/app/shared/constants/auth';
import type { IAddress } from 'src/app/shared/models/address';
import type { CheckoutView, ShippingQuoteView } from 'src/app/shared/models/checkout';
import { sameFinancials, validSummary } from 'src/app/shared/models/financial-summary';
import { destination, emptyAddress, sameBilling, validAddress } from 'src/app/shared/models/purchase-address';
import { MoneyPipe } from 'src/app/shared/pipes/money.pipe';
import { cents, matchesLines } from '../checkout-shipping';
import { AddressReviewComponent, PurchaseAddressComponent } from '../purchase-address.component';
import { GuestApi, GuestBasket, GuestLine, GuestSession, GuestTerms, guestHost } from './guest-api';

function validMoney(value: ShippingQuoteView | CheckoutView): boolean {
  const { totalMinor, currency, financial, financialHash, total, subtotal, shipping } = value;
  return currency === 'eur' && !!financial && !!financialHash && /^[A-F0-9]{64}$/.test(financialHash) &&
    typeof totalMinor === 'number' && totalMinor > 0 && cents(total) === totalMinor &&
    cents(subtotal) + cents(shipping) === totalMinor && validSummary(financial, totalMinor);
}

function samePurchase(q: ShippingQuoteView | CheckoutView, view: CheckoutView): boolean {
  return ('attemptId' in q ? q.id === view.id && q.attemptId === view.attemptId &&
    q.shippingQuoteId === view.shippingQuoteId && sameBilling(q.billToAddress, view.billToAddress) : q.id === view.shippingQuoteId) &&
    q.financialHash === view.financialHash && q.totalMinor === view.totalMinor &&
    q.subtotal === view.subtotal && q.shipping === view.shipping && sameFinancials(q.financial, view.financial);
}

@Component({
  selector: 'app-guest-checkout', imports: [MatButtonModule, MatStepperModule, RouterLink, TranslatePipe,
    PurchaseAddressComponent, AddressReviewComponent, OrderTotalsComponent, MoneyPipe],
  templateUrl: './guest-checkout.component.html', styleUrl: './guest-checkout.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class GuestCheckoutComponent implements OnInit, OnDestroy {
  readonly text = TranslationKeys.Checkout;
  readonly guest = this.text.Guest;
  private readonly api = inject(GuestApi);
  private readonly destroy = inject(DestroyRef);
  private readonly account = inject(AccountService);
  private readonly source = toSignal(inject(BasketService).basket$);
  readonly copies = computed(() => {
    const items = this.source()?.items;
    return items?.map(i => ({ productId: i.id, productVariantId: i.productVariantId ?? undefined, quantity: i.quantity })) ?? [];
  });
  readonly session = signal<GuestSession | null>(null);
  readonly basket = signal<GuestBasket | null>(null);
  readonly shipping = signal<IAddress | null>(emptyAddress());
  readonly billing = signal<IAddress | null>(null);
  readonly quote = signal<ShippingQuoteView | null>(null);
  readonly checkout = signal<CheckoutView | null>(null);
  readonly email = signal('');
  readonly code = signal('');
  readonly consent = signal(false);
  readonly editing = signal(false);
  readonly busy = signal(false);
  readonly problem = signal('');
  readonly blocked = signal(false);
  private active?: Subscription;
  private poll?: Subscription;
  private expiry?: Subscription;
  private generation = 0;
  private stopped = false;
  readonly canQuote = computed(() => {
    const address = this.shipping(), bill = this.billing(), session = this.session();
    return !!address && validAddress(address) && (!bill || validAddress(bill)) &&
      !!session?.canStart && !!session.verified && !this.editing() && !!this.basket()?.lines.length;
  });
  readonly status = computed(() => {
    switch (this.checkout()?.state) {
      case 'PaymentVerified': return this.guest.Paid;
      case 'ReviewRequired': return this.text.Payment.Review;
      case 'Cancelled': return this.guest.Cancelled;
      case 'Expired': return this.guest.Expired;
      case 'CancelPending':
      case 'Verifying': return this.text.Payment.Waiting;
      default: return this.guest.Prepare;
    }
  });

  ngOnInit() {
    this.account.currentUser$.pipe(takeUntilDestroyed(this.destroy)).subscribe(user => {
      if (user || !guestHost()) this.stop();
    });
    this.refresh();
  }
  ngOnDestroy() { this.stop(); }
  @HostListener('window:storage', ['$event'])
  storage(event: StorageEvent) {
    if (event.key === null || event.key === LOCAL_STORAGE_KEYS.AUTH_TOKEN) this.stop();
  }
  @HostListener('window:pagehide')
  stop() {
    this.stopped = true;
    this.clear();
    this.problem.set(this.guest.Anonymous);
  }
  @HostListener('window:pageshow', ['$event'])
  restored(event: PageTransitionEvent) {
    // Never bring an unverified form or an old payment decision back from the browser cache.
    if (event.persisted && guestHost()) {
      this.stopped = false;
      this.refresh();
    }
  }
  private clear() {
    this.generation++;
    this.active?.unsubscribe();
    this.poll?.unsubscribe();
    this.invalidate();
    this.checkout.set(null);
    this.session.set(null);
    this.basket.set(null);
    this.email.set('');
    this.code.set('');
    this.shipping.set(emptyAddress());
    this.billing.set(null);
    this.editing.set(false);
    this.busy.set(false);
    this.blocked.set(false);
  }
  invalidate() {
    this.expiry?.unsubscribe();
    this.quote.set(null);
    this.consent.set(false);
  }
  private fail(error: { status?: number; error?: { code?: string } }) {
    const code = error?.error?.code;
    if (error?.status === 401 || error?.status === 403 || code === 'guest_csrf' || code === 'guest_session_required') {
      this.clear();
      this.problem.set(this.guest.Expired);
    } else if (code === 'guest_code_invalid') this.problem.set(this.guest.Invalid);
    else if (code === 'guest_contact_invalid') this.problem.set(TranslationKeys.Validation.InvalidEmail);
    else if (code === 'tracked_variant_required') this.problem.set(TranslationKeys.Product.ChooseOptions);
    else if (code === 'invalid_address') this.problem.set(this.guest.AddressInvalid);
    else if (error?.status === 429 || code === 'guest_throttled') this.problem.set(this.guest.Limit);
    else {
      this.invalidate();
      this.blocked.set(true);
      this.problem.set(error?.status === 409 || error?.status === 410 ? this.guest.Stale : this.guest.Problem);
    }
  }
  private run<T>(request: Observable<T>, accept: (result: T) => void) {
    if (this.busy() || this.stopped) return;
    if (!guestHost()) return this.stop();
    const current = ++this.generation;
    this.poll?.unsubscribe();
    this.busy.set(true);
    this.problem.set('');
    const subscription = request.pipe(take(1)).subscribe({
      next: value => {
        if (current !== this.generation) return;
        this.busy.set(false);
        if (!guestHost()) return this.stop();
        accept(value);
      },
      error: error => {
        if (current !== this.generation) return;
        this.busy.set(false);
        this.fail(error);
      }
    });
    if (current === this.generation) this.active = subscription;
  }
  refresh() {
    if (this.busy() || this.stopped) return;
    this.clear();
    this.run(this.api.inspect(), s => this.hydrate(s));
  }
  begin() {
    const current = this.session();
    if (current?.canStart && !current.csrf) this.run(this.api.begin(), s => this.hydrate(s));
  }
  end() {
    const s = this.session();
    if (s?.csrf) this.run(this.api.end(s), () => this.refresh());
  }
  private hydrate(s: GuestSession) {
    this.session.set(s);
    if (!s.csrf) return;
    this.email.set(s.email ?? '');
    if (s.accepted) this.readStatus(s);
    else if (s.canStart) this.run(this.api.basket(s), b => this.basket.set(b));
  }
  replace() {
    const s = this.session(), basket = this.basket(), lines = this.copies();
    if (!s?.canStart || !basket || !lines.length || s.accepted || this.blocked()) return;
    this.invalidate();
    this.run(this.api.replace(s, { version: basket.version, lines }), value => this.basket.set(value));
  }
  label(line: GuestLine) {
    const items = this.source()?.items;
    const item = items?.find(i => i.id === line.productId && i.productVariantId === line.productVariantId) ??
      items?.find(i => i.id === line.productId && i.productVariantId == null);
    return item ? [item.productName, item.variantDescription].filter(Boolean).join(' · ') :
      '#' + line.productId + (line.productVariantId ? ' / #' + line.productVariantId : '');
  }
  edit() {
    this.editing.set(true);
    this.code.set('');
    this.invalidate();
  }
  send() {
    const s = this.session();
    if (!s?.canStart || s.accepted || !this.email().trim() || this.blocked()) return;
    this.invalidate();
    this.code.set('');
    this.run(this.api.contact(s, this.email().trim()), session => {
      this.session.set(session);
      this.editing.set(false);
    });
  }
  verify() {
    const s = this.session(), code = this.code().trim();
    if (!s?.challenged || !/^\d{8}$/.test(code) || this.blocked()) return;
    this.code.set('');
    this.run(this.api.verify(s, code), session => {
      this.session.set(session);
      this.email.set(session.email ?? '');
      if (!session.verified) this.problem.set(this.guest.Invalid);
    });
  }
  private terms(): GuestTerms {
    return { basketVersion: this.basket()!.version, shipToAddress: destination(this.shipping()!),
      ...(this.billing() && !sameBilling(this.shipping(), this.billing())
        ? { billToAddress: destination(this.billing()!) } : {}) };
  }
  price() {
    if (!this.canQuote() || this.blocked()) return;
    this.invalidate();
    const terms = this.terms(), basket = this.basket()!;
    this.run(this.api.quote(this.session()!, terms), quote => {
      const remaining = Date.parse(quote.expiresAt) - Date.now();
      if (!this.canQuote() || JSON.stringify(terms) !== JSON.stringify(this.terms()) ||
          !quote.id || !quote.requestKey || quote.service !== 'standard' || !(remaining > 0) ||
          !validMoney(quote) || !matchesLines(quote, basket.lines)) return this.fail({ status: 409 });
      this.quote.set(quote);
      this.expiry = timer(remaining).subscribe(() => {
        this.invalidate();
        this.problem.set(this.text.ShippingQuote.Expired);
      });
    });
  }
  // An accepted draft is recovered through the same guest cookie. No new request
  // key, confirmation, or cancellation is inferred from a missing response.
  submit() {
    const s = this.session(), quote = this.quote();
    if (!s || !quote || this.checkout() || this.blocked() || !this.consent() || !this.canQuote() ||
        this.busy() || !(Date.parse(quote.expiresAt) > Date.now())) return;
    this.run(this.api.start(s, this.terms(), quote), view => {
      if (!sameBilling(this.terms().billToAddress, view?.billToAddress)) return this.fail({ status: 409 });
      const proceed = this.consent() && this.quote() === quote;
      if (this.accept(view, quote) && proceed && view.state === 'Ready') this.collect(s, view);
    });
  }
  continue() {
    const view = this.checkout(), s = this.session();
    if (!s || !view || !this.consent() || this.blocked() || this.busy()) return;
    if (view.state === 'Ready') this.collect(s, view);
    if (view.state === 'Preparing') this.run(this.api.resume(s), next => this.accept(next, view));
  }
  private collect(s: GuestSession, view: CheckoutView) {
    this.consent.set(false);
    if (!(Date.parse(view.expiresAt) > Date.now())) return this.fail({ status: 410 });
    this.run(this.api.confirm(s, view), next => this.accept(next, view));
  }
  cancel() {
    const view = this.checkout(), s = this.session();
    if (s && view && ['Preparing','Ready','Expired'].includes(view.state) && !this.blocked())
      this.run(this.api.cancel(s, view.attemptId), next => this.accept(next, view));
  }
  private readStatus(s: GuestSession, remaining = 60) {
    const prior = this.checkout();
    this.run(this.api.status(s), result => {
      if (!result.checkout) return this.fail({ status: 409 });
      this.accept(result.checkout, prior, remaining);
    });
  }
  private accept(view: CheckoutView, expected: CheckoutView | ShippingQuoteView | null, remaining = 60): boolean {
    this.invalidate();
    if (!view?.id || !view.attemptId || !view.shippingQuoteId || view.paymentProfile || !validMoney(view) ||
        (expected && !samePurchase(expected, view))) {
      this.fail({ status: 409 });
      return false;
    }
    this.session.update(s => s && ({ ...s, accepted: true, email: undefined, canStart: false }));
    this.checkout.set(view);
    this.email.set('');
    this.shipping.set(null);
    this.billing.set(null);
    this.basket.set(null);
    if (remaining > 0 && ['Preparing','Verifying','CancelPending'].includes(view.state))
      this.poll = timer(2000).subscribe(() => this.readStatus(this.session()!, remaining - 1));
    return true;
  }
}
