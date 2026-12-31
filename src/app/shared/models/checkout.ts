import { FinancialSummary } from './financial-summary';
import { IAddress } from './address';
import type { CheckoutAddressSelection } from './saved-address';
export interface CheckoutInput {
  billToAddress?: IAddress;
  shippingQuote?: ShippingQuoteView;
  basketId: string;
  deliveryMethodId: number;
  shipToAddress: IAddress;
  lines: {productId: number; productVariantId?: number; quantity: number}[];
}
export interface ShippingQuoteInput {
  addressSelection?: CheckoutAddressSelection;
  billToAddress?: IAddress;
  shipToAddress: IAddress;
  service: 'standard';
  basketId: string;
  lines: CheckoutInput['lines'];
}
export interface ShippingQuoteLine {
  productId: number;
  variantId: number;
  quantity: number;
  unitPriceMinor: number;
}

export interface ShippingQuoteView {
  totalMinor?: number;
  financialHash?: string | null;
  financial?: FinancialSummary | null;
  requestKey: string;
  deliveryMethodId: number;
  lines: ShippingQuoteLine[];
  id: string;
  service: string;
  ruleVersion: string;
  currency: string;
  subtotal: number;
  shipping: number;
  total: number;
  expiresAt: string;
}
export type DeliveryPlan =
  | { kind: 'unavailable' | 'quoted' }
  | { kind: 'saved'; input: CheckoutInput; view: CheckoutView };

export type PaymentProfile = 'apple-v1' | 'google-v1' | 'both-v1' | 'paypal-v1';

export interface CheckoutView {
  recoveryReference?: string;
  billToAddress?: IAddress;
  paymentProfile?: PaymentProfile;
  totalMinor?: number;
  financialHash?: string | null;
  canRequestCancellation?: boolean;
  financial?: FinancialSummary | null;
  shippingQuoteId?: string;
  id: string; attemptId: string; state: 'Preparing'|'Ready'|'Verifying'|'PaymentVerified'|'ReviewRequired'|'Expired'|'Cancelled'|'CancelPending';
  orderId: number|null; expiresAt: string; subtotal: number; shipping: number; total: number; currency: string;
  reviewReason: string|null;
}
export interface CheckoutConfirmation {
  checkout: CheckoutView;
  clientSecret: string|null;
  instruction?: 'Collect' | 'Wait' | 'Review';
}

export interface CheckoutPaymentConfiguration { publishableKey: string; cardElementOrigin?: string; paymentProfile?: PaymentProfile; }
