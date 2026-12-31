import type { CheckoutView, ShippingQuoteView } from 'src/app/shared/models/checkout';
import { sameFinancials, validSummary } from 'src/app/shared/models/financial-summary';
import { sameBilling } from 'src/app/shared/models/purchase-address';
import { cents } from '../checkout-shipping';

export function validMoney(value: ShippingQuoteView | CheckoutView): boolean {
  const { totalMinor, currency, financial, financialHash, total, subtotal, shipping } = value;
  return currency === 'eur' && !!financial && !!financialHash && /^[A-F0-9]{64}$/.test(financialHash) &&
    typeof totalMinor === 'number' && totalMinor > 0 && cents(total) === totalMinor &&
    cents(subtotal) + cents(shipping) === totalMinor && validSummary(financial, totalMinor);
}

export function samePurchase(q: ShippingQuoteView | CheckoutView, view: CheckoutView): boolean {
  return ('attemptId' in q ? q.id === view.id && q.attemptId === view.attemptId &&
    q.shippingQuoteId === view.shippingQuoteId && sameBilling(q.billToAddress, view.billToAddress) : q.id === view.shippingQuoteId) &&
    q.financialHash === view.financialHash && q.totalMinor === view.totalMinor &&
    q.subtotal === view.subtotal && q.shipping === view.shipping && sameFinancials(q.financial, view.financial);
}
