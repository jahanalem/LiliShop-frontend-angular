import type { Stripe, StripeElements, StripePaymentElement } from '@stripe/stripe-js';
import { stripeLocale } from 'src/app/core/helpers/stripe-utils';
import type { CheckoutInput, CheckoutView } from 'src/app/shared/models/checkout';
import { sameFinancials, validSummary } from 'src/app/shared/models/financial-summary';

// A restored pre-D1a fingerprint has no cents field. Use the server's retained view in that case.
export function cardTerms(input: CheckoutInput | null, retained?: CheckoutView | null) {
  if (!input) return null;
  const quote = input.shippingQuote;
  const offer = retained ?? quote;
  const amount = offer?.totalMinor;
  if (!offer || typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0 ||
      !['eur', 'usd', 'gbp'].includes(offer.currency) ||
      (offer.financial && !validSummary(offer.financial, amount)) ||
      (offer.financial != null) !== (offer.financialHash != null) ||
      (retained && (quote?.id !== (retained.shippingQuoteId ?? undefined) ||
        (quote && (quote.currency !== retained.currency || quote.total !== retained.total ||
          (quote.totalMinor != null && quote.totalMinor !== amount) ||
          (quote.financialHash ?? null) !== (retained.financialHash ?? null) ||
          !sameFinancials(quote.financial, retained.financial)))))) return null;
  return { amount, currency: offer.currency, key: JSON.stringify([input, amount, offer.currency, offer.financialHash]) };
}

export class DeferredCard {
  readonly elements: StripeElements;
  readonly field: StripePaymentElement;

  constructor(stripe: Stripe, readonly terms: NonNullable<ReturnType<typeof cardTerms>>, language: string, dark: boolean) {
    if (typeof stripe.confirmPayment !== 'function') throw new Error('Payment form unavailable');
    this.elements = stripe.elements({
      mode: 'payment', amount: terms.amount, currency: terms.currency, captureMethod: 'automatic',
      allowedPaymentMethodTypes: ['card'], locale: stripeLocale(language),
      appearance: { theme: dark ? 'night' : 'stripe', variables: { fontSizeBase: '16px' } }
    });
    if (typeof this.elements.submit !== 'function') throw new Error('Payment form unavailable');
    this.field = this.elements.create('payment', {
      wallets: { applePay: 'never', googlePay: 'never', link: 'never' },
      fields: { billingDetails: { name: 'never' } }
    });
  }

  destroy(): void {
    try { this.field.destroy(); } catch { /* Do not forward SDK diagnostics. */ }
  }
}
