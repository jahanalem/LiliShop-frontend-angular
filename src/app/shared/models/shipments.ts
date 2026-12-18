export interface ShipmentQuantity {
  orderItemId: number;
  quantity: number;
}

interface ParcelIdentity {
  commandId: string;
  expectedRevision: number;
}

export interface ShippingProgress {
  status: 'NotDispatched' | 'PartiallyDispatched' | 'FullyDispatched';
  dispatchedUnits: number;
  purchasedUnits: number;
  awaitingHandover: boolean;
  issueReported: boolean;
}

export type ParcelRequest =
  | { kind: 'dispatch'; parcel: string; command: ParcelIdentity & {
      carrier: string; trackingNumber: string | null; handoverConfirmed: boolean;
    } }
  | { kind: 'dispatch-issue'; parcel: string; command: ParcelIdentity & { reason: string } }
  | { kind: 'remaining'; command: ParcelIdentity }
  | { kind: 'pack'; parcel: string; command: ParcelIdentity & { packedWeightGrams: number; packaging: string | null } }
  | { kind: 'manual'; parcel: string | null; command: ShipmentCommand };

export interface ShipmentCommand extends ParcelIdentity {
  reason: string;
  items: ShipmentQuantity[];
}

export interface ShipmentAction {
  commandId: string;
  actorId: number;
  shipmentId: string;
  action: 'Created' | 'Voided' | 'Packed' | 'Dispatched' | 'DispatchIssue';
  carrier: string | null;
  trackingNumber: string | null;
  packedWeightGrams: number | null;
  packaging: string | null;
  reason: string;
  revision: number;
  shipmentRevision: number;
  createdAt: string;
}

export interface ShipmentLine {
  orderItemId: number;
  name: string;
  sku: string | null;
  purchased: number;
  fulfilled: number;
  allocated: number;
  available: number;
}

export interface ShipmentDetail {
  id: string;
  state: 'Draft' | 'Voided' | 'Packed' | 'Dispatched';
  revision: number;
  service: string;
  createdAt: string;
  voidedAt: string | null;
  items: ShipmentQuantity[];
}

export interface ShipmentPlan {
  orderId: number;
  revision: number;
  blockReason: string | null;
  countryCode: string | null;
  service: string | null;
  emailState: string | null;
  lines: ShipmentLine[];
  parcels: ShipmentDetail[];
  history: ShipmentAction[];
  shipping: ShippingProgress;
  packingBlockReason: string | null;
  maxPackedWeightGrams: number | null;
}
