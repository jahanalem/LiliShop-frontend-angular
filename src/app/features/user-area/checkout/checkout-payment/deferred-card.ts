import type { Stripe, StripeElements, StripePaymentElement } from '@stripe/stripe-js';
import { stripeLocale } from 'src/app/core/helpers/stripe-utils';
import type { CheckoutInput, CheckoutView, PaymentProfile } from 'src/app/shared/models/checkout';
import { sameFinancials, validSummary } from 'src/app/shared/models/financial-summary';

// A restored pre-D1a fingerprint has no cents field. Use the server's retained view in that case.
export function cardTerms(input: CheckoutInput | null, retained?: CheckoutView | null, offered?: PaymentProfile) {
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
  // An older retained purchase is card-only even on a newly enabled host.
  const profile = retained ? retained.paymentProfile : offered;
  if (!knownProfile(profile) || !knownProfile(offered)) return null;
  // PayPal changes the intent allowlist. Rollback makes this profile read-only,
  // and a new PayPal offer must never expand an accepted wallet or card profile.
  if (profile === 'paypal-v1' && (offered !== profile || offer.currency !== 'eur')) return null;
  const presented = offered === 'paypal-v1' ? (profile === offered ? profile : undefined) :
    profile === 'both-v1' ? offered :
    offered === 'both-v1' || offered === profile ? profile : undefined;
  return { amount, currency: offer.currency, profile, presented,
    key: JSON.stringify([input, amount, offer.currency, offer.financialHash, profile, presented]) };
}

export function knownProfile(value: unknown): boolean {
  return value === undefined || value === 'apple-v1' || value === 'google-v1' || value === 'both-v1' || value === 'paypal-v1';
}

export class DeferredCard {
  readonly elements: StripeElements;
  readonly field: StripePaymentElement;

  constructor(stripe: Stripe, readonly terms: NonNullable<ReturnType<typeof cardTerms>>, language: string, dark: boolean) {
    if (typeof stripe.confirmPayment !== 'function') throw new Error('Payment form unavailable');
    this.elements = stripe.elements({
      mode: 'payment', amount: terms.amount, currency: terms.currency, captureMethod: 'automatic',
      allowedPaymentMethodTypes: terms.presented === 'paypal-v1' ? ['card', 'paypal'] : ['card'],
      locale: stripeLocale(language),
      appearance: { theme: dark ? 'night' : 'stripe', variables: { fontSizeBase: '16px' } }
    });
    if (typeof this.elements.submit !== 'function') throw new Error('Payment form unavailable');
    const apple = terms.presented === 'apple-v1' || terms.presented === 'both-v1';
    const google = terms.presented === 'google-v1' || terms.presented === 'both-v1';
    this.field = this.elements.create('payment', {
      ...(terms.presented === 'paypal-v1'
        ? { layout: 'tabs' as const, paymentMethodOrder: ['card', 'paypal'] } : {}),
      wallets: { applePay: apple ? 'auto' : 'never', googlePay: google ? 'auto' : 'never', link: 'never' },
      fields: { billingDetails: { name: 'never' } }
    });
  }

  destroy(): void {
    try { this.field.destroy(); } catch { /* Do not forward SDK diagnostics. */ }
  }
}
