import type { Stripe, StripeElementLocale } from '@stripe/stripe-js';

declare global {
  interface Window {
    paymentConsent?: () => boolean;
    requestPaymentScript?: (runtime: 'v3' | 'clover') => boolean;
  }
}

export function canUseStripe(): boolean {
  return window.paymentConsent?.() === true && typeof window.Stripe === 'function';
}

export function getStripeInstance(apiKey: string): Stripe {
  if (!canUseStripe()) throw new Error('Payment form unavailable');
  return window.Stripe!(apiKey);
}

export function stripeLocale(language: string): StripeElementLocale {
  switch (language) {
    case 'de': case 'ar': case 'es': case 'ru': case 'zh': case 'tr': case 'da': case 'sv': return language;
    default: return 'en'; // Includes Persian and Hindi, which Clover does not offer.
  }
}

// Per-tab correlation only. Every status read is still authenticated by the API.
const returnKey = 'lilishop.payment-return.v1';
const checkoutId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function rememberReturn(id: string): void {
  if (!checkoutId.test(id)) throw new Error('Invalid checkout reference');
  sessionStorage.setItem(returnKey, id);
}

export function forgetReturn(): void {
  try { sessionStorage.removeItem(returnKey); } catch { /* Storage is unavailable. */ }
}

export function returnCheckout(): string | null {
  try {
    const id = sessionStorage.getItem(returnKey);
    return id && checkoutId.test(id) ? id : null;
  } catch { return null; }
}
