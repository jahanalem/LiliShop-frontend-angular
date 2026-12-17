import { BasketService } from './basket.service';
import { AccountService } from './account.service';
import {
  CheckoutInput, CheckoutView, CheckoutConfirmation, CheckoutPaymentConfiguration, ShippingQuoteInput, ShippingQuoteView,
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

      return this.startOrResume(key, saved ?? {requestKey: crypto.randomUUID(), fingerprint, checkoutId: null}, normalized);
    }));
  }

  private resolveBeforeChange(key: string, saved: SavedCheckout, input: CheckoutInput): Observable<CheckoutView> {
    // Look up a lost start response without preparing the old basket or creating an intent.
    return this.http.post<{found: boolean; checkout?: CheckoutView | null}>(`${this.baseUrl}checkout/resolve`,
      {...JSON.parse(saved.fingerprint), requestKey: saved.requestKey}, this.checkoutOptions()).pipe(
      switchMap(result => from(this.storageKey()).pipe(map(ownerKey => {
        if (ownerKey !== key || this.requireCurrent(key, saved).checkoutId) throw new Error('Checkout changed during lookup');
        if (result?.found === false && result.checkout == null) {
          // A delayed original POST and this click must never create two sessions.
          return saved.requestKey;
        }
        const view = result?.checkout;
        if (result?.found !== true || !view?.id) throw new Error('Checkout lookup unavailable');
        this.saveResponse(key, saved, view);
        if (view.state === 'Cancelled') return crypto.randomUUID();
        throw { error: { code: 'checkout_input_changed' }, savedCheckout: view };
      }))),
      catchError(error => {
        if (error?.savedCheckout) throw error;
        throw { error: { code: 'checkout_lookup_unavailable' } };
      }),
      switchMap(requestKey => {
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

  private startOrResume(key: string, identity: SavedCheckout, input: CheckoutInput): Observable<CheckoutView> {
    // Persist before the first HTTP request. An absent response never means the server did nothing.
    if (!identity.checkoutId) localStorage.setItem(key, JSON.stringify(identity));
    const result = identity.checkoutId
      ? this.http.post<CheckoutView>(`${this.baseUrl}checkout/${identity.checkoutId}/resume`, {}, this.checkoutOptions())
      : this.http.post<CheckoutView>(`${this.baseUrl}checkout`, { ...input, requestKey: identity.requestKey }, this.checkoutOptions());
    return result.pipe(tap(view => this.saveResponse(key, identity, view)));
  }

  // Another tab can replace the saved purchase while this request is in flight.
  private requireCurrent(key: string, saved: SavedCheckout): SavedCheckout {
    const current = this.read(key);
    if (!current || current.requestKey !== saved.requestKey || current.fingerprint !== saved.fingerprint) {
      throw { error: { code: 'checkout_input_changed' } };
    }
    return current;
  }

  private saveResponse(key: string, saved: SavedCheckout, view: CheckoutView): void {
    const current = this.requireCurrent(key, saved);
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
      const result = saved.checkoutId ? this.http.post<CheckoutView>(`${this.baseUrl}checkout/${saved.checkoutId}/resume`, {}, this.checkoutOptions())
        : this.http.post<CheckoutView>(`${this.baseUrl}checkout`, { ...JSON.parse(saved.fingerprint), requestKey: saved.requestKey }, this.checkoutOptions());
      return result.pipe(tap(view => this.saveResponse(key, saved, view)));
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
