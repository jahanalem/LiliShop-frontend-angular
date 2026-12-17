import { BasketService } from './basket.service';
import { AccountService } from './account.service';
import {
  CheckoutInput, CheckoutView, CheckoutConfirmation, CheckoutPaymentConfiguration, DeliveryPlan, ShippingQuoteInput, ShippingQuoteView,
} from 'src/app/shared/models/checkout';
import { normalizeDeliveryCountryCode } from 'src/app/shared/models/delivery-country';

import { catchError, map, Observable, of, from, firstValueFrom, switchMap, take, tap } from 'rxjs';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';
import { HttpClient, HttpContext, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { environment } from 'src/environments/environment';
import { IDeliveryMethod } from 'src/app/shared/models/deliveryMethod';
import { Router } from '@angular/router';


interface SavedCheckout { requestKey: string; fingerprint: string; checkoutId: string | null; }

@Injectable({
  providedIn: 'root'
})
export class CheckoutService {
  private http = inject(HttpClient);
  private account = inject(AccountService);
  private baskets = inject(BasketService);

  private readonly baseUrl: string = environment.apiUrl;
  private router = inject(Router);

  /**
   * Fetches available delivery methods from the server.
   *
   * Sends a GET request to fetch all available delivery methods and sorts them by price in descending order.
   *
   * @returns {Observable<IDeliveryMethod[]>} An Observable of an array of delivery methods.
   */
  getDeliveryMethods(): Observable<IDeliveryMethod[]> {
    const url = `${this.baseUrl}orders/deliveryMethods`;
    return this.http.get<IDeliveryMethod[]>(url).pipe(
      map((dm: IDeliveryMethod[]) => dm.sort((a, b) => b.price - a.price)),
      catchError((error: HttpErrorResponse) => {
        if (error.status === 401) {
          console.error('User is not authenticated. Please log in.');
          this.router.navigate(['/account/login']);
        } else if (error.status === 404) {
          console.warn('No delivery methods found.');
        } else {
          console.error('An error occurred while fetching delivery methods:', error);
        }

        return of([]);
      })
    );
  }

  // Checkout views own recovery and show a single message without the raw HTTP URL.
  private checkoutOptions() {
    return { context: new HttpContext().set(HANDLE_ERROR_LOCALLY, true) };
  }

  getShippingQuote(input: ShippingQuoteInput): Observable<ShippingQuoteView> {
    return this.http.post<ShippingQuoteView>(`${this.baseUrl}checkout/shipping-quotes`, input, this.checkoutOptions());
  }

  // A saved purchase takes precedence over today's rollout and prices, including after a lost response.
  deliveryPlan(): Observable<DeliveryPlan> {
    return from(this.storageKey()).pipe(switchMap(key => {
      const saved = this.read(key);
      if (!saved) return this.shippingMode();
      const input: CheckoutInput = JSON.parse(saved.fingerprint);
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
        return { kind: result.requiresQuote ? 'quoted' : 'legacy' } as DeliveryPlan;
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
      basketId: input.basketId.trim(), deliveryMethodId: input.deliveryMethodId,
      shipToAddress: {
        firstName: a.firstName.trim(), lastName: a.lastName.trim(), street: a.street.trim(),
        city: a.city.trim(), state: a.state.trim(), zipCode: a.zipCode.trim(),
        ...(countryCode === null ? {} : { countryCode })
      },
      lines
    };
  }

  prepareCheckout(input: CheckoutInput): Observable<CheckoutView> {
    return from(this.storageKey()).pipe(switchMap(key => {
      const normalized = this.normalize(input);
      const fingerprint = JSON.stringify(normalized);
      const saved = this.read(key);
      if (saved && JSON.stringify(this.normalize(JSON.parse(saved.fingerprint))) !== fingerprint) {
        if (saved.checkoutId) throw { error: { code: 'checkout_input_changed' } };
        return this.resolveBeforeChange(key, saved, normalized);
      }

      return this.startOrResume(key, saved ?? {
        requestKey: input.shippingQuote?.requestKey ?? crypto.randomUUID(), fingerprint, checkoutId: null
      }, normalized);
    }));
  }

  private resolveBeforeChange(key: string, saved: SavedCheckout, input: CheckoutInput): Observable<CheckoutView> {
    // Look up a lost start response without preparing the old basket or creating an intent.
    return this.resolve(saved).pipe(
      switchMap(result => from(this.storageKey()).pipe(map(ownerKey => {
        if (ownerKey !== key || this.requireCurrent(key, saved).checkoutId) throw new Error('Checkout changed during lookup');
        if (result?.found === false && result.checkout == null) {
          // A delayed original POST and this click must never create two sessions.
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
        const replacement = {requestKey, fingerprint: JSON.stringify(input), checkoutId: null};
        return this.startOrResume(key, replacement, input).pipe(tap({error: error => {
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
      body: { purchase: { ...purchase, requestKey }, quote: { id, service, ruleVersion, currency, subtotal, shipping, total } },
    };
  }

  private resolve(saved: SavedCheckout) {
    const request = this.request(JSON.parse(saved.fingerprint), saved.requestKey);
    return this.http.post<{found: boolean; checkout?: CheckoutView | null}>(
      `${request.url}/resolve`, request.body, this.checkoutOptions());
  }

  private startOrResume(key: string, identity: SavedCheckout, input: CheckoutInput): Observable<CheckoutView> {
    const request = this.request(input, identity.requestKey);
    // Persist before the first HTTP request. An absent response never means the server did nothing.
    if (!identity.checkoutId) localStorage.setItem(key, JSON.stringify(identity));
    const result = identity.checkoutId
      ? this.http.post<CheckoutView>(`${this.baseUrl}checkout/${identity.checkoutId}/resume`, {}, this.checkoutOptions())
      : this.http.post<CheckoutView>(request.url, request.body, this.checkoutOptions());
    return result.pipe(tap({
      next: view => this.saveResponse(key, identity, view),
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
    const input: CheckoutInput = JSON.parse(saved.fingerprint);
    const quote = input.shippingQuote;
    if (quote?.id !== (view.shippingQuoteId ?? undefined) || (quote &&
        (quote.subtotal !== view.subtotal || quote.shipping !== view.shipping ||
         quote.total !== view.total || quote.currency !== view.currency))) {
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
      return this.startOrResume(key, saved, JSON.parse(saved.fingerprint));
    }));
  }
  confirmation(id: string): Observable<CheckoutConfirmation> {
    return this.http.post<CheckoutConfirmation>(`${this.baseUrl}checkout/${id}/confirmation`, {}, this.checkoutOptions()).pipe(
      switchMap(async response => {
        // The signed-in owner or saved purchase can change while confirmation is in flight.
        const current = this.read(await this.storageKey());
        if (current?.checkoutId !== id || response.checkout.id !== id) {
          throw { error: { code: 'checkout_input_changed' } };
        }
        this.checkTerms(current, response.checkout);
        return response;
      })
    );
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
