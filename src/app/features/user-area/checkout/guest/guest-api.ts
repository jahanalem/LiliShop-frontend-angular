import { HttpBackend, HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { throwError, timeout } from 'rxjs';
import { LOCAL_STORAGE_KEYS } from 'src/app/shared/constants/auth';
import type { CheckoutView, ShippingQuoteView } from 'src/app/shared/models/checkout';
import type { IAddress } from 'src/app/shared/models/address';
import { LanguageService } from 'src/app/core/services/language.service';

export interface GuestSession {
  canStart: boolean;
  csrf?: string;
  verified: boolean;
  challenged: boolean;
  accepted: boolean;
  email?: string;
}
export interface GuestLine { productId: number; productVariantId?: number; quantity: number }
export interface GuestBasket { version: number; lines: GuestLine[] }
export interface GuestTerms {
  basketVersion: number;
  shipToAddress: IAddress;
  billToAddress?: IAddress;
}

export function guestHost(): boolean {
  try {
    return location.protocol === 'https:' && location.hostname === 'localhost' &&
      !localStorage.getItem(LOCAL_STORAGE_KEYS.AUTH_TOKEN);
  } catch { return false; }
}

// The guest cookie is the only credential. These requests must never enter
// bearer refresh, account command replay, or the global error logger.
@Injectable({ providedIn: 'root' })
export class GuestApi {
  private readonly http = new HttpClient(inject(HttpBackend));
  private readonly language = inject(LanguageService);

  private request<T>(method: string, route: string, session?: GuestSession, body?: unknown) {
    if (!guestHost() || (session && !session.csrf)) return throwError(() => ({ status: 401 }));
    return this.http.request<T>(method, '/api/guest/' + route, {
      body, withCredentials: true, cache: 'no-store', redirect: 'error',
      headers: {
        'X-Guest-Request': '1', 'Accept-Language': this.language.currentCode(),
        ...(session?.csrf ? { 'X-Guest-CSRF': session.csrf } : {})
      }
    }).pipe(timeout(30000));
  }

  inspect() { return this.request<GuestSession>('GET', 'session'); }
  begin() { return this.request<GuestSession>('POST', 'session', undefined, {}); }
  end(s: GuestSession) { return this.request<void>('DELETE', 'session', s); }
  basket(s: GuestSession) { return this.request<GuestBasket>('GET', 'basket', s); }
  replace(s: GuestSession, basket: GuestBasket) { return this.request<GuestBasket>('PUT', 'basket', s, basket); }
  contact(s: GuestSession, email: string) {
    return this.request<GuestSession>('POST', 'contact', s, { email, language: this.language.currentCode() });
  }
  verify(s: GuestSession, code: string) { return this.request<GuestSession>('POST', 'verify', s, { code }); }
  quote(s: GuestSession, terms: GuestTerms) {
    return this.request<ShippingQuoteView>('POST', 'shipping-quotes', s, { ...terms, service: 'standard' });
  }
  start(s: GuestSession, terms: GuestTerms, quote: ShippingQuoteView) {
    const { requestKey, id, service, ruleVersion, currency, subtotal, shipping, total, financialHash } = quote;
    return this.request<CheckoutView>('POST', 'checkout', s, { ...terms, requestKey,
      quote: { id, service, ruleVersion, currency, subtotal, shipping, total, financialHash } });
  }
  status(s: GuestSession) { return this.request<{checkout: CheckoutView | null}>('GET', 'checkout', s); }
  resume(s: GuestSession) { return this.request<CheckoutView>('POST', 'checkout/resume', s, {}); }
  confirm(s: GuestSession, view: CheckoutView) {
    const { attemptId, totalMinor, shippingQuoteId, financialHash, currency } = view;
    return this.request<CheckoutView>('POST', 'checkout/confirmation', s,
      { attemptId, totalMinor, shippingQuoteId, financialHash, currency });
  }
  cancel(s: GuestSession, attemptId: string) {
    return this.request<CheckoutView>('POST', 'checkout/cancel', s, { attemptId });
  }
}
