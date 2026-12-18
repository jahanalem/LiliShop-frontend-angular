export interface ShipmentQuantity {
  orderItemId: number;
  quantity: number;
}

interface ParcelIdentity {
  commandId: string;
  expectedRevision: number;
}

export type ParcelRequest =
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
  action: 'Created' | 'Voided' | 'Packed';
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
  state: 'Draft' | 'Voided' | 'Packed';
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
  packingBlockReason: string | null;
  maxPackedWeightGrams: number | null;
}
