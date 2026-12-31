import { sameFinancials } from 'src/app/shared/models/financial-summary';
import { BasketService } from './basket.service';
import { AccountService } from './account.service';
import {
  CheckoutInput, CheckoutView, CheckoutConfirmation, CheckoutPaymentConfiguration, PaymentProfile, DeliveryPlan, ShippingQuoteInput, ShippingQuoteView,
} from 'src/app/shared/models/checkout';
import { normalizeDeliveryCountryCode } from 'src/app/shared/models/delivery-country';
import { destination, sameBilling } from 'src/app/shared/models/purchase-address';

import { catchError, map, Observable, of, from, firstValueFrom, forkJoin, switchMap, take, tap, timeout } from 'rxjs';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';
import { HttpClient, HttpContext } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { environment } from 'src/environments/environment';


interface SavedCheckout { requestKey: string; fingerprint: string; checkoutId: string | null; }
type RetainedInput = CheckoutInput & { separateBilling?: true };

// Keep the existing request identity, but never persist the separate billing address.
// The server binds that address to the quote and returns it only to its owner.
function retained(input: CheckoutInput): string {
  const { billToAddress, ...original } = input;
  return JSON.stringify(billToAddress ? { ...original, separateBilling: true } : original);
}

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
    return this.http.post<ShippingQuoteView>(`${this.baseUrl}checkout/shipping-quotes`, input, this.checkoutOptions());
  }

  // A saved purchase takes precedence over today's rollout and prices, including after a lost response.
  deliveryPlan(): Observable<DeliveryPlan> {
    return from(this.storageKey()).pipe(switchMap(key => {
      const saved = this.read(key);
      if (!saved) return this.shippingMode();
      const { separateBilling, ...input }: RetainedInput = JSON.parse(saved.fingerprint);
      const lookup = saved.checkoutId
        ? this.http.get<CheckoutView>(`${this.baseUrl}checkout/${saved.checkoutId}`, this.checkoutOptions())
        : this.resolve(saved).pipe(
            map(result => {
              if (result.found === false && !result.checkout) return null;
              if (!result.found || !result.checkout?.id) throw new Error('Checkout lookup unavailable');
              return result.checkout;
            }));
      return lookup.pipe(switchMap(view => {
        this.requireCurrent(key, saved);
        if (!view) return this.shippingMode();
        this.saveResponse(key, saved, view);
        if (separateBilling) input.billToAddress = view.billToAddress;
        if (view.state === 'Cancelled') return this.shippingMode();
        if (view.state === 'PaymentVerified') void this.finishVerified(view.id).catch(() => { });
        return of<DeliveryPlan>({ kind: 'saved', input, view });
      }));
    }));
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

  private async storageKey(): Promise<string> {
    const user = await firstValueFrom(this.account.currentUser$.pipe(take(1)));
    if (!user?.email || !user.token) throw new Error('Authentication required');
    return `lilishop.checkout.v1:${user.id ?? user.email.toLowerCase()}`;
  }

  // Use stable field order and the server's whitespace rules for old and new fingerprints.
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
    const key = await this.storageKey();
    const saved = this.read(key);
    if (!saved || !previous.orderId || previous.state !== 'ReviewRequired' || saved.checkoutId !== previous.id) {
      throw new Error('Saved checkout changed');
    }
    const { view, availability, mode } = await firstValueFrom(forkJoin({
      view: this.http.get<CheckoutView>(`${this.baseUrl}checkout/${previous.id}`, this.checkoutOptions()),
      availability: this.availability(),
      mode: this.shippingMode(),
    }).pipe(timeout(30000)));
    if (await this.storageKey() !== key || this.requireCurrent(key, saved).checkoutId !== previous.id ||
        view.id !== previous.id || view.orderId !== previous.orderId || view.attemptId !== previous.attemptId ||
        view.state !== 'ReviewRequired') throw new Error('Check the saved payment again');
    this.checkTerms(saved, view);
    return availability?.canStart === true && mode.kind === 'quoted';
  }

  prepareCheckout(input: CheckoutInput, separateFrom?: CheckoutView | null, origin?: string, profile?: PaymentProfile): Observable<CheckoutView> {
    return from(this.storageKey()).pipe(switchMap(key => {
      const normalized = this.normalize(input);
      const fingerprint = retained(normalized);
      const saved = this.read(key);
      if (separateFrom && saved?.checkoutId === separateFrom.id) {
        const quote = normalized.shippingQuote;
        if (!quote || !separateFrom.orderId || separateFrom.state !== 'ReviewRequired' ||
            quote.requestKey === saved.requestKey || quote.id === separateFrom.shippingQuoteId) {
          throw { error: { code: 'checkout_input_changed' } };
        }
        this.checkTerms(saved, separateFrom);
        return this.startOrResume(key, { requestKey: quote.requestKey, fingerprint, checkoutId: null }, normalized, origin, profile);
      }
      if (separateFrom && (!saved || saved.fingerprint !== fingerprint)) {
        throw { error: { code: 'checkout_input_changed' } };
      }
      if (saved && (JSON.parse(saved.fingerprint).separateBilling
        ? saved.fingerprint !== fingerprint
        : JSON.stringify(this.normalize(JSON.parse(saved.fingerprint))) !== fingerprint)) {
        if (saved.checkoutId) throw { error: { code: 'checkout_input_changed' } };
        return this.resolveBeforeChange(key, saved, normalized, origin, profile);
      }

      return this.startOrResume(key, saved ?? {
        requestKey: input.shippingQuote?.requestKey ?? crypto.randomUUID(), fingerprint, checkoutId: null
      }, normalized, origin, profile);
    }));
  }

  private resolveBeforeChange(key: string, saved: SavedCheckout, input: CheckoutInput, origin?: string, profile?: PaymentProfile): Observable<CheckoutView> {
    // Look up a lost start response without preparing the old basket or creating an intent.
    return this.resolve(saved).pipe(
      switchMap(result => from(this.storageKey()).pipe(map(ownerKey => {
        if (ownerKey !== key || this.requireCurrent(key, saved).checkoutId) throw new Error('Checkout changed during lookup');
        if (result?.found === false && result.checkout == null) {
          // The legacy endpoint can now only replay a matching session. A confirmed miss
          // can move to a server-issued quote key. Never replace an uncertain quoted key.
          if (input.shippingQuote && !JSON.parse(saved.fingerprint).shippingQuote) return input.shippingQuote.requestKey;
          return saved.requestKey;
        }
        const view = result?.checkout;
        if (result?.found !== true || !view?.id) throw new Error('Checkout lookup unavailable');
        this.saveResponse(key, saved, view);
        if (view.state === 'Cancelled') return input.shippingQuote?.requestKey ?? crypto.randomUUID();
        throw { error: { code: 'checkout_input_changed' }, savedCheckout: view };
      }))),
      catchError(error => {
        if (error?.savedCheckout) throw error;
        throw { error: { code: 'checkout_lookup_unavailable' } };
      }),
      switchMap(requestKey => {
        if (input.shippingQuote && requestKey !== input.shippingQuote.requestKey) {
          throw { error: { code: 'checkout_outcome_uncertain' } };
        }
        const replacement = {requestKey, fingerprint: retained(input), checkoutId: null};
        return this.startOrResume(key, replacement, input, origin, profile).pipe(tap({error: error => {
          // The original start may have committed between lookup and submit.
          // Keep its exact input recoverable without overwriting another tab's newer status.
          if (requestKey === saved.requestKey && error?.status === 409 && error.error?.code === 'request_key_conflict'
              && localStorage.getItem(key) === JSON.stringify(replacement)) {
            localStorage.setItem(key, JSON.stringify(saved));
          }
        }}));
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

  private resolve(saved: SavedCheckout) {
    if (JSON.parse(saved.fingerprint).separateBilling) {
      if (!/^[a-f0-9-]{36}$/i.test(saved.requestKey)) throw new Error('Invalid request identity');
      return this.http.get<{found: boolean; checkout?: CheckoutView | null}>(
        this.baseUrl + 'checkout/by-request/' + saved.requestKey, this.checkoutOptions());
    }
    const request = this.request(JSON.parse(saved.fingerprint), saved.requestKey);
    return this.http.post<{found: boolean; checkout?: CheckoutView | null}>(
      `${request.url}/resolve`, request.body, this.checkoutOptions());
  }

  private startOrResume(key: string, identity: SavedCheckout, input: CheckoutInput, origin?: string, profile?: PaymentProfile): Observable<CheckoutView> {
    const request = this.request(input, identity.requestKey);
    if (profile && (!origin || !input.shippingQuote)) throw { error: { code: 'payment_form_changed' } };
    const startUrl = profile ? request.url + '/wallet/' + encodeURIComponent(profile) : request.url;
    // Persist before the first HTTP request. An absent response never means the server did nothing.
    if (!identity.checkoutId) localStorage.setItem(key, JSON.stringify(identity));
    const result = identity.checkoutId
      ? this.http.post<CheckoutView>(`${this.baseUrl}checkout/${identity.checkoutId}/resume`, {}, this.checkoutOptions(origin))
      : this.http.post<CheckoutView>(startUrl, request.body, this.checkoutOptions(origin));
    return result.pipe(tap({
      next: view => {
        this.saveResponse(key, identity, view);
        if (input.billToAddress && !sameBilling(input.billToAddress, view.billToAddress))
          throw { error: { code: 'shipping_terms_mismatch' }, savedCheckout: view };
      },
      error: error => {
        // Only a definitive rejection before the first claim can retire this exact draft.
        const rejected = input.shippingQuote
          ? [409, 410].includes(error.status) && ['shipping_quote_expired', 'shipping_quote_outdated'].includes(error.error?.code)
          : error.status === 409 && error.error?.code === 'shipping_quote_required';
        if (rejected && !identity.checkoutId && localStorage.getItem(key) === JSON.stringify(identity)) {
          localStorage.removeItem(key);
        }
      }
    }));
  }

  // Another tab can replace the saved purchase while this request is in flight.
  private requireCurrent(key: string, saved: SavedCheckout): SavedCheckout {
    const current = this.read(key);
    if (!current || current.requestKey !== saved.requestKey || current.fingerprint !== saved.fingerprint) {
      throw { error: { code: 'checkout_input_changed' } };
    }
    return current;
  }

  private checkTerms(saved: SavedCheckout, view: CheckoutView): void {
    const input: RetainedInput = JSON.parse(saved.fingerprint);
    const quote = input.shippingQuote;
    if (!!input.separateBilling !== !!view.billToAddress || quote?.id !== (view.shippingQuoteId ?? undefined) || (quote &&
        (quote.subtotal !== view.subtotal || quote.shipping !== view.shipping ||
         quote.total !== view.total || quote.currency !== view.currency ||
        (quote.totalMinor != null && quote.totalMinor !== view.totalMinor) ||
        (view.financialHash != null && quote.financialHash !== view.financialHash) ||
        !sameFinancials(quote.financial, view.financial)))) {
      throw { error: { code: 'shipping_terms_mismatch' }, savedCheckout: view };
    }
  }

  private saveResponse(key: string, saved: SavedCheckout, view: CheckoutView): void {
    const current = this.requireCurrent(key, saved);
    this.checkTerms(saved, view);
    if (current.checkoutId && current.checkoutId !== view.id) throw { error: { code: 'checkout_input_changed' } };
    if (view.state === 'Cancelled') localStorage.removeItem(key);
    else if (!current.checkoutId) localStorage.setItem(key, JSON.stringify({ ...current, checkoutId: view.id }));
  }

  private read(key: string): SavedCheckout | null {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (typeof saved.requestKey !== 'string' || typeof saved.fingerprint !== 'string') throw new Error('Saved checkout identity is invalid');
    return saved;
  }
  retainedStatus(): Observable<CheckoutView | null> {
    return from(this.storageKey()).pipe(switchMap(key => {
      const saved = this.read(key);
      if (!saved?.checkoutId) return of(null);
      return this.status(saved.checkoutId).pipe(map(view => {
        this.saveResponse(key, saved, view);
        return view.state === 'Cancelled' ? null : view;
      }));
    }));
  }
  status(id: string): Observable<CheckoutView> {
    return this.http.get<CheckoutView>(`${this.baseUrl}checkout/${id}`, this.checkoutOptions()).pipe(tap(view => {
      if (view.state === 'PaymentVerified') void this.finishVerified(view.id).catch(() => { });
    }));
  }
  private async finishVerified(id: string): Promise<void> {
    const key = await this.storageKey(); const saved = this.read(key);
    if (saved?.checkoutId !== id) return;
    const input = this.normalize(JSON.parse(saved.fingerprint));
    const basket = this.baskets.getCurrentBasketValue();
    const actual = basket?.items.map(x => ({ productId: x.id, productVariantId: x.productVariantId ?? undefined, quantity: x.quantity }))
      .sort((a, b) => a.productId - b.productId || (a.productVariantId ?? 0) - (b.productVariantId ?? 0));
    // Clear only the basket that was paid for; preserve edits/new baskets made in another tab.
    if (basket?.id === input.basketId && JSON.stringify(actual) === JSON.stringify(input.lines))
      await firstValueFrom(this.baskets.deleteBasket(basket));
    if (this.read(key)?.checkoutId === id) localStorage.removeItem(key);
  }
  resumeSavedCheckout(expectedId?: string): Observable<CheckoutView | null> {
    return from(this.storageKey()).pipe(switchMap(key => {
      const saved = this.read(key);
      if (expectedId && saved?.checkoutId !== expectedId) throw { error: { code: 'checkout_input_changed' } };
      if (!saved) return of(null);
      if (!saved.checkoutId && JSON.parse(saved.fingerprint).separateBilling)
        return this.deliveryPlan().pipe(map(plan => plan.kind === 'saved' ? plan.view : null));
      return this.startOrResume(key, saved, JSON.parse(saved.fingerprint));
    }));
  }
  confirmation(id: string, element?: CheckoutView, presentedProfile?: PaymentProfile): Observable<CheckoutConfirmation> {
    const body = element ? {
      ...(element.paymentProfile ? { paymentProfile: element.paymentProfile, presentedProfile } : {}),
      attemptId: element.attemptId, shippingQuoteId: element.shippingQuoteId, financialHash: element.financialHash,
      currency: element.currency, totalMinor: element.totalMinor, origin: location.origin
    } : {};
    const route = element ? 'card-element/confirmation' : 'confirmation';
    return this.http.post<CheckoutConfirmation>(`${this.baseUrl}checkout/${id}/${route}`, body, this.checkoutOptions()).pipe(
      switchMap(async response => {
        // The signed-in owner or saved purchase can change while confirmation is in flight.
        const current = this.read(await this.storageKey());
        if (current?.checkoutId !== id || response.checkout.id !== id ||
            (element && (element.id !== id || element.attemptId !== response.checkout.attemptId))) {
          throw { error: { code: 'checkout_input_changed' } };
        }
        this.checkTerms(current, response.checkout);
        return response;
      })
    );
  }
  // A My Orders link may refer to a different attempt than this tab's current basket.
  cancelOrderCheckout(id:string) {
    return this.http.post<CheckoutView>(this.baseUrl+'checkout/'+encodeURIComponent(id)+'/cancel',{},this.checkoutOptions());
  }
  cancelSavedCheckout(expectedId?: string): Observable<CheckoutView | null> {
    return from(this.storageKey()).pipe(switchMap(key => {
      const saved = this.read(key);
      if (expectedId && saved?.checkoutId !== expectedId) throw { error: { code: 'checkout_input_changed' } };
      // An unknown outcome must be resolved before cancellation.
      if (saved && !saved.checkoutId) throw { error: { code: 'checkout_outcome_uncertain' } };
      return saved?.checkoutId ? this.http.post<CheckoutView>(`${this.baseUrl}checkout/${saved.checkoutId}/cancel`, {}, this.checkoutOptions())
        .pipe(tap(view => this.saveResponse(key, saved, view))) : of(null);
    }));
  }
}
