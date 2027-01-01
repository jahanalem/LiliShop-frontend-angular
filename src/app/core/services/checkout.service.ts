import { sameFinancials } from 'src/app/shared/models/financial-summary';
import { BasketService } from './basket.service';
import { AccountService } from './account.service';
import {
  CheckoutInput, CheckoutView, CheckoutConfirmation, CheckoutPaymentConfiguration, PaymentProfile, DeliveryPlan, ShippingQuoteInput, ShippingQuoteView,
} from 'src/app/shared/models/checkout';
import { normalizeDeliveryCountryCode } from 'src/app/shared/models/delivery-country';
import { destination, sameBilling } from 'src/app/shared/models/purchase-address';

import { catchError, defer, map, Observable, of, from, firstValueFrom, forkJoin, switchMap, tap, timeout } from 'rxjs';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';
import { HttpClient, HttpContext } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { environment } from 'src/environments/environment';


import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  Recovery, correlationId, readRecovery, recoveryKey, sanitizeRegisteredCheckouts, unassignedRecoveries, writeRecovery
} from './checkout-recovery';

interface Owner { key: string; finishing?: string }
interface Lookup {
  found: boolean;
  checkout?: CheckoutView;
  recovery?: Omit<CheckoutInput, 'basketId' | 'billToAddress'> & { matchesBasket: boolean };
}
const changed = () => ({ error: { code: 'checkout_input_changed' } });
const uncertain = () => ({ error: { code: 'checkout_outcome_uncertain' } });

@Injectable({
  providedIn: 'root'
})
export class CheckoutService {
  private http = inject(HttpClient);
  private account = inject(AccountService);
  private baskets = inject(BasketService);

  private readonly baseUrl: string = environment.apiUrl;

  // Checkout views own recovery and show a single message without the raw HTTP URL.
  private checkoutOptions(origin?: string) {
    return { context: new HttpContext().set(HANDLE_ERROR_LOCALLY, true),
      ...(origin ? { headers: { 'X-Card-Element-Origin': origin } } : {}) };
  }

  getShippingQuote(input: ShippingQuoteInput): Observable<ShippingQuoteView> {
    return defer(() => {
      const owner = this.active();
      return this.http.post<ShippingQuoteView>(`${this.baseUrl}checkout/shipping-quotes`, input, this.checkoutOptions())
        .pipe(tap(() => this.active(owner)));
    });
  }

  // A new object for each sign-in fences late responses even for A → logout → A.
  private owner: Owner | null = null;
  private reviewed?: { requestKey: string; input: CheckoutInput; view?: CheckoutView };

  constructor() {
    this.account.currentUser$.pipe(takeUntilDestroyed()).subscribe(user => {
      const key = user?.token && user.id ? recoveryKey(user.id) : null;
      if (key !== this.owner?.key) {
        this.reviewed = undefined;
        this.owner = key ? { key } : null;
      }
    });
  }

  private active(expected?: Owner): Owner {
    if (!this.owner || expected && this.owner !== expected || this.account.isSessionCurrent?.() === false) throw changed();
    return this.owner;
  }

  private stored(owner: Owner): Recovery | null {
    this.active(owner);
    return readRecovery(owner.key);
  }

  private requireCurrent(owner: Owner, saved: Recovery): Recovery {
    const current = this.stored(owner);
    if (!current || current.requestKey !== saved.requestKey || current.quoted !== saved.quoted ||
        (saved.checkoutId && current.checkoutId !== saved.checkoutId)) throw changed();
    return current;
  }

  private load(owner: Owner): Observable<Recovery | null> {
    sanitizeRegisteredCheckouts();
    const current = this.stored(owner);
    if (current) return of(current);
    const pending = unassignedRecoveries();
    if (!pending.length) return of(null);
    return from(this.claimLegacy(owner, pending));
  }

  private async claimLegacy(owner: Owner, keys: string[]) {
    for (const key of keys) {
      this.active(owner);
      const record = readRecovery(key);
      if (!record?.requestKey) continue;
      const reply = await firstValueFrom(this.resolve(record));
      if (this.stored(owner) || JSON.stringify(record) !== localStorage.getItem(key)) throw changed();
      if (reply.found === false && !reply.checkout) continue;
      const id = reply.checkout?.id;
      if (!reply.found || !id || record.checkoutId && record.checkoutId !== id) throw uncertain();
      const saved = { ...record, checkoutId: id };
      writeRecovery(owner.key, saved);
      localStorage.removeItem(key);
      return saved;
    }
    return null;
  }

  // This read-only lookup returns accepted terms only to the authenticated owner.
  private recover(owner: Owner, saved: Recovery): Observable<DeliveryPlan> {
    if (!saved.requestKey) throw uncertain();
    const basket = this.baskets.getCurrentBasketValue();
    const basketId = basket?.id ?? null;
    const lines = basket?.items.map(x => ({
      productId: x.id, productVariantId: x.productVariantId ?? undefined, quantity: x.quantity
    })) ?? [];
    return this.http.post<Lookup>(this.baseUrl + 'checkout/by-request/' + saved.requestKey,
      { basketId, lines }, this.checkoutOptions()).pipe(switchMap(result => {
      const current = this.requireCurrent(owner, saved);
      if (!current.checkoutId && result?.found === false && !result.checkout) return this.shippingMode();
      const view = result?.checkout;
      const details = result?.recovery;
      if (result?.found !== true || !view || !details?.shipToAddress ||
          !Array.isArray(details.lines) || !details.lines.length ||
          (details.shippingQuote && details.shippingQuote.requestKey !== saved.requestKey)) throw uncertain();
      const matches = !!basketId && details.matchesBasket === true;
      const input = this.normalize({
        basketId: matches ? basketId : '', lines: matches ? lines : details.lines,
        shipToAddress: details.shipToAddress, billToAddress: view.billToAddress,
        deliveryMethodId: details.deliveryMethodId, shippingQuote: details.shippingQuote ?? undefined
      });
      this.saveResponse(owner, saved, view, input);
      if (view.state === 'Cancelled') return this.shippingMode();
      return of<DeliveryPlan>({ kind: 'saved', input, view });
    }));
  }

  deliveryPlan(): Observable<DeliveryPlan> {
    return defer(() => {
      const owner = this.active();
      return this.load(owner).pipe(
        switchMap(saved => saved ? this.recover(owner, saved) : this.shippingMode()),
        tap(plan => {
          this.active(owner);
          if (plan.kind === 'saved' && plan.view.state === 'PaymentVerified')
            void this.finishVerified(owner, plan.view.id).catch(() => {});
        })
      );
    });
  }

  private shippingMode(): Observable<DeliveryPlan> {
    return this.http.get<{requiresQuote: boolean}>(`${this.baseUrl}checkout/shipping-mode`, this.checkoutOptions()).pipe(
      map(result => {
        if (typeof result?.requiresQuote !== 'boolean') throw new Error('Shipping mode unavailable');
        return { kind: result.requiresQuote ? 'quoted' : 'unavailable' } as const;
      }));
  }

  availability(): Observable<{ canStart: boolean }> {
    return this.http.get<{ canStart: boolean }>(`${this.baseUrl}checkout/availability`, this.checkoutOptions());
  }

  paymentConfiguration(): Observable<CheckoutPaymentConfiguration> {
    return this.http.get<CheckoutPaymentConfiguration>(`${this.baseUrl}checkout/payment-configuration`, this.checkoutOptions());
  }

  // Compare reviewed inputs only in memory using the server's whitespace rules.
  private normalize(input: CheckoutInput): CheckoutInput {
    const a = input.shipToAddress;
    const countryCode = normalizeDeliveryCountryCode(a.countryCode);
    const lines = input.lines.map(line => ({
      productId: line.productId, productVariantId: line.productVariantId ?? undefined, quantity: line.quantity
    })).sort((x, y) => x.productId - y.productId || (x.productVariantId ?? 0) - (y.productVariantId ?? 0));
    return {
      ...(input.shippingQuote ? { shippingQuote: input.shippingQuote } : {}),
      ...(input.billToAddress && !sameBilling(a, input.billToAddress) ? { billToAddress: destination(input.billToAddress) } : {}),
      basketId: input.basketId.trim(), deliveryMethodId: input.deliveryMethodId,
      shipToAddress: {
        firstName: a.firstName.trim(), lastName: a.lastName.trim(), street: a.street.trim(),
        city: a.city.trim(), state: a.state.trim(), zipCode: a.zipCode.trim(),
        ...(countryCode === null ? {} : { countryCode })
      },
      lines
    };
  }

  // Read only. The original identity stays active through quoting, including a reload or an unavailable rate.
  async checkSeparateOrder(previous: CheckoutView): Promise<boolean> {
    const owner = this.active();
    const saved = this.stored(owner);
    if (!saved || !previous.orderId || previous.state !== 'ReviewRequired' || saved.checkoutId !== previous.id) {
      throw new Error('Saved checkout changed');
    }
    const { view, availability, mode } = await firstValueFrom(forkJoin({
      view: this.http.get<CheckoutView>(`${this.baseUrl}checkout/${previous.id}`, this.checkoutOptions()),
      availability: this.availability(),
      mode: this.shippingMode(),
    }).pipe(timeout(30000)));
    if (this.requireCurrent(owner, saved).checkoutId !== previous.id ||
        view.id !== previous.id || view.orderId !== previous.orderId || view.attemptId !== previous.attemptId ||
        view.state !== 'ReviewRequired') throw new Error('Check the saved payment again');
    this.checkTerms(this.bound(saved), view);
    return availability?.canStart === true && mode.kind === 'quoted';
  }

  prepareCheckout(input: CheckoutInput, separateFrom?: CheckoutView | null, origin?: string, profile?: PaymentProfile): Observable<CheckoutView> {
    return defer(() => {
      const owner = this.active();
      const normalized = this.normalize(input);
      const quote = normalized.shippingQuote;
      return this.load(owner).pipe(switchMap(saved => {
        this.active(owner);
        if (separateFrom && saved?.checkoutId === separateFrom.id) {
          if (!quote || !separateFrom.orderId || separateFrom.state !== 'ReviewRequired' ||
              quote.requestKey === saved.requestKey || quote.id === separateFrom.shippingQuoteId) throw changed();
          this.checkTerms(this.bound(saved), separateFrom);
          return this.start(owner, normalized, quote.requestKey, origin, profile);
        }
        if (!saved) {
          if (separateFrom) throw changed();
          return this.start(owner, normalized, quote?.requestKey ?? crypto.randomUUID(), origin, profile);
        }

        const known = this.reviewed && this.reviewed.requestKey === saved.requestKey ? this.reviewed.input : null;
        const same = known && JSON.stringify(known) === JSON.stringify(normalized);
        if (separateFrom && !same) throw changed();
        if (saved.checkoutId) {
          // A reload must first restore the owner's accepted terms through deliveryPlan.
          if (!same || !known.basketId) throw changed();
          return this.resume(owner, saved, origin);
        }
        if (!saved.requestKey) throw uncertain();
        if (same) return this.start(owner, normalized, saved.requestKey, origin, profile);
        return this.resolveBeforeChange(owner, saved, normalized, origin, profile);
      }));
    });
  }

  private resolve(saved: Recovery) {
    if (!saved.requestKey) throw uncertain();
    return this.http.get<Lookup>(this.baseUrl + 'checkout/by-request/' + saved.requestKey, this.checkoutOptions());
  }

  private resolveBeforeChange(owner: Owner, saved: Recovery, input: CheckoutInput, origin?: string, profile?: PaymentProfile) {
    // A missing response does not release the original server request identity.
    return this.resolve(saved).pipe(
      map(result => {
        if (this.requireCurrent(owner, saved).checkoutId) throw changed();
        if (result?.found === false && !result.checkout) {
          // Legacy starts are replay-only. An uncertain quoted key cannot be replaced.
          return !saved.quoted && input.shippingQuote ? input.shippingQuote.requestKey : saved.requestKey!;
        }
        const view = result?.checkout;
        if (result?.found !== true || !view || !correlationId(view.id)) throw uncertain();
        if (view.state === 'Cancelled') {
          this.clear(owner, saved);
          return input.shippingQuote?.requestKey ?? crypto.randomUUID();
        }
        writeRecovery(owner.key, { ...saved, checkoutId: view.id });
        this.reviewed = undefined;
        throw { ...changed(), savedCheckout: view };
      }),
      catchError(error => {
        if (error?.savedCheckout) throw error;
        throw { error: { code: 'checkout_lookup_unavailable' } };
      }),
      switchMap(key => {
        if (input.shippingQuote && key !== input.shippingQuote.requestKey) throw uncertain();
        return this.start(owner, input, key, origin, profile);
      })
    );
  }

  private request(input: CheckoutInput, requestKey: string) {
    const { shippingQuote, ...purchase } = input;
    if (!shippingQuote) return { url: `${this.baseUrl}checkout`, body: { ...purchase, requestKey } };
    if (shippingQuote.requestKey !== requestKey || shippingQuote.deliveryMethodId !== purchase.deliveryMethodId) {
      throw { error: { code: 'checkout_input_changed' } };
    }
    const { id, service, ruleVersion, currency, subtotal, shipping, total } = shippingQuote;
    return {
      url: `${this.baseUrl}checkout/quoted`,
      body: { purchase: { ...purchase, requestKey }, quote: { id, service, ruleVersion, currency, subtotal, shipping, total,
        ...(shippingQuote.financialHash ? { financialHash: shippingQuote.financialHash } : {}) } },
    };
  }

  private start(owner: Owner, input: CheckoutInput, requestKey: string, origin?: string, profile?: PaymentProfile) {
    this.active(owner);
    const request = this.request(input, requestKey);
    if (profile && (!origin || !input.shippingQuote)) throw { error: { code: 'payment_form_changed' } };
    const startUrl = profile ? request.url + '/wallet/' + encodeURIComponent(profile) : request.url;
    const saved = { requestKey, checkoutId: null, quoted: !!input.shippingQuote };
    writeRecovery(owner.key, saved);
    this.reviewed = { requestKey, input };
    return this.http.post<CheckoutView>(startUrl, request.body, this.checkoutOptions(origin)).pipe(tap({
      next: view => this.saveResponse(owner, saved, view, input),
      error: error => {
        if (this.owner !== owner || this.reviewed?.input !== input) return;
        // Only a definitive rejection before the first claim can retire this exact draft.
        const rejected = input.shippingQuote
          ? [409, 410].includes(error.status) && ['shipping_quote_expired', 'shipping_quote_outdated'].includes(error.error?.code)
          : error.status === 409 && error.error?.code === 'shipping_quote_required';
        if (rejected && localStorage.getItem(owner.key) === JSON.stringify(saved)) this.clear(owner, saved);
        if (error.error?.code === 'request_key_conflict') this.reviewed = undefined;
      }
    }));
  }

  private resume(owner: Owner, saved: Recovery, origin?: string) {
    const input = this.bound(saved);
    return this.http.post<CheckoutView>(this.baseUrl + 'checkout/' + saved.checkoutId + '/resume', {},
      this.checkoutOptions(origin)).pipe(tap(view => this.saveResponse(owner, saved, view, input)));
  }

  private bound(saved: Recovery): CheckoutInput {
    if (!this.reviewed || this.reviewed.requestKey !== saved.requestKey ||
        this.reviewed.view && this.reviewed.view.id !== saved.checkoutId) throw changed();
    return this.reviewed.input;
  }

  private checkTerms(input: CheckoutInput, view: CheckoutView): void {
    const quote = input.shippingQuote;
    if (!sameBilling(input.billToAddress, view.billToAddress) || quote?.id !== (view.shippingQuoteId ?? undefined) || (quote &&
        (quote.subtotal !== view.subtotal || quote.shipping !== view.shipping ||
         quote.total !== view.total || quote.currency !== view.currency ||
        (quote.totalMinor != null && quote.totalMinor !== view.totalMinor) ||
        (view.financialHash != null && quote.financialHash !== view.financialHash) ||
        !sameFinancials(quote.financial, view.financial)))) {
      throw { error: { code: 'shipping_terms_mismatch' }, savedCheckout: view };
    }
  }

  private clear(owner: Owner, saved: Recovery) {
    this.requireCurrent(owner, saved);
    localStorage.removeItem(owner.key);
    this.reviewed = undefined;
  }

  private saveResponse(owner: Owner, saved: Recovery, view: CheckoutView, input: CheckoutInput): void {
    const current = this.requireCurrent(owner, saved);
    if (!correlationId(view.id) || current.checkoutId && current.checkoutId !== view.id) throw changed();
    this.checkTerms(input, view);
    if (view.state === 'Cancelled') return this.clear(owner, current);
    if (!current.checkoutId) writeRecovery(owner.key, { ...current, checkoutId: view.id });
    this.reviewed = {requestKey: saved.requestKey!, input, view};
  }

  retainedStatus(): Observable<CheckoutView | null> {
    return defer(() => {
      const owner = this.active();
      return this.load(owner).pipe(switchMap(saved => {
        if (!saved?.checkoutId) return of(null);
        return this.status(saved.checkoutId).pipe(map(view => {
          this.requireCurrent(owner, saved);
          if (view.state !== 'Cancelled') return view;
          this.clear(owner, saved);
          return null;
        }));
      }));
    });
  }

  status(id: string): Observable<CheckoutView> {
    return defer(() => {
      const owner = this.active();
      return this.http.get<CheckoutView>(this.baseUrl + 'checkout/' + encodeURIComponent(id), this.checkoutOptions()).pipe(tap(view => {
        this.active(owner);
        if (view.id !== id) throw changed();
        if (view.state === 'PaymentVerified') void this.finishVerified(owner, id).catch(() => {});
      }));
    });
  }

  private async finishVerified(owner: Owner, id: string): Promise<void> {
    if (owner.finishing === id) return;
    owner.finishing = id;
    try {
      await this.cleanupPaidBasket(owner, id);
    } finally {
      if (owner.finishing === id) owner.finishing = undefined;
    }
  }

  private async cleanupPaidBasket(owner: Owner, id: string): Promise<void> {
    const saved = this.stored(owner);
    if (saved?.checkoutId !== id) return;
    if (!this.reviewed?.view || this.reviewed.view.id !== id) {
      // A payment return can arrive on a new page without a reviewed basket in memory.
      const plan = await firstValueFrom(this.recover(owner, saved));
      if (plan.kind !== 'saved' || plan.view.state !== 'PaymentVerified') return;
    }
    this.requireCurrent(owner, saved);
    const input = this.bound(saved);
    const basket = this.baskets.getCurrentBasketValue();
    const actual = basket?.items.map(x => ({ productId: x.id, productVariantId: x.productVariantId ?? undefined, quantity: x.quantity }))
      .sort((a, b) => a.productId - b.productId || (a.productVariantId ?? 0) - (b.productVariantId ?? 0));
    // Clear only the basket that was paid for; preserve edits/new baskets made in another tab.
    if (basket?.id === input.basketId && JSON.stringify(actual) === JSON.stringify(input.lines))
      await firstValueFrom(this.baskets.deleteBasket(basket));
    this.clear(owner, saved);
  }

  resumeSavedCheckout(expectedId?: string): Observable<CheckoutView | null> {
    return defer(() => {
      const owner = this.active();
      return this.load(owner).pipe(switchMap(saved => {
        if (expectedId && saved?.checkoutId !== expectedId) throw changed();
        if (!saved) return of(null);
        if (!saved.checkoutId || this.reviewed?.view?.id !== saved.checkoutId)
          return this.deliveryPlan().pipe(map(plan => plan.kind === 'saved' ? plan.view : null));
        return this.resume(owner, saved);
      }));
    });
  }

  confirmation(id: string, element?: CheckoutView, presentedProfile?: PaymentProfile): Observable<CheckoutConfirmation> {
    const body = element ? {
      ...(element.paymentProfile ? { paymentProfile: element.paymentProfile, presentedProfile } : {}),
      attemptId: element.attemptId, shippingQuoteId: element.shippingQuoteId, financialHash: element.financialHash,
      currency: element.currency, totalMinor: element.totalMinor, origin: location.origin
    } : {};
    const route = element ? 'card-element/confirmation' : 'confirmation';
    return defer(() => {
      const owner = this.active();
      const saved = this.stored(owner);
      if (saved?.checkoutId !== id || this.reviewed?.view?.id !== id) throw changed();
      const input = this.bound(saved);
      const accepted = this.reviewed.view;
      return this.http.post<CheckoutConfirmation>(this.baseUrl + 'checkout/' + id + '/' + route, body, this.checkoutOptions()).pipe(
        tap(response => {
          this.requireCurrent(owner, saved);
          if (this.reviewed?.input !== input || response.checkout.id !== id ||
              accepted.attemptId !== response.checkout.attemptId ||
              (element && (element.id !== id || element.attemptId !== response.checkout.attemptId))) throw changed();
          this.checkTerms(input, response.checkout);
        })
      );
    });
  }
  // A My Orders link may refer to a different attempt than this tab's current basket.
  cancelOrderCheckout(id:string) {
    return defer(() => {
      const owner = this.active();
      return this.http.post<CheckoutView>(this.baseUrl + 'checkout/' + encodeURIComponent(id) + '/cancel', {}, this.checkoutOptions())
        .pipe(tap(() => this.active(owner)));
    });
  }
  cancelSavedCheckout(expectedId?: string): Observable<CheckoutView | null> {
    return defer(() => {
      const owner = this.active();
      return this.load(owner).pipe(switchMap(saved => {
        if (expectedId && saved?.checkoutId !== expectedId) throw changed();
        if (!saved) return of(null);
        if (!saved.checkoutId) throw uncertain();
        return this.cancelOrderCheckout(saved.checkoutId).pipe(tap(view => {
          this.requireCurrent(owner, saved);
          if (view.id !== saved.checkoutId) throw changed();
          if (this.reviewed?.requestKey === saved.requestKey) this.checkTerms(this.bound(saved), view);
          if (view.state === 'Cancelled') this.clear(owner, saved);
        }));
      }));
    });
  }
}
