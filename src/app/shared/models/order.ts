import { FinancialSummary } from './financial-summary';
import { IAddress } from "./address";

export interface IOrderToCreate {
  basketId        : string;
  deliveryMethodId: number;
  shipToAddress   : IAddress;
}

export interface DispatchedParcel {
  dispatchedAt: string;
  deliveryStatus?: 'Verified' | 'Disputed' | 'Reported' | 'Unknown';
  carrier: string;
  trackingNumber?: string | null;
  items: Pick<IOrderItem, 'productName' | 'sku' | 'variantDescription' | 'quantity'>[];
}

export interface IOrder {
  hasAfterSaleAccount?: boolean;
  hasAfterSaleActivity?: boolean;
  hasCashReservation?: boolean;
  financial?: FinancialSummary | null;
  paymentStatusCheckoutId?: string | null;
  shippingStatus?: 'NotDispatched' | 'PartiallyDispatched' | 'FullyDispatched' | null;
  parcels?: DispatchedParcel[] | null;
  id            : number;
  buyerEmail    : string;
  orderDate     : string;
  shipToAddress : IAddress;
  deliveryMethod: string;
  shippingPrice : number | null;
  orderItems    : IOrderItem[];
  subtotal      : number;
  status        : string;
  total         : number | null;
  moneySnapshotState?: 'Unresolved' | 'Captured' | 'RecoveredFromInvoice';
  currency      : string | null;
}

export interface IOrderItem {
  lineGross?: number | null;
  productId         : number;
  productName       : string;
  pictureUrl        : string;
  price             : number;
  quantity          : number;
  sku?              : string;
  variantDescription?: string;
}
