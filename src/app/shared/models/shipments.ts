export interface ShipmentQuantity {
  orderItemId: number;
  quantity: number;
}

interface ParcelIdentity {
  commandId: string;
  expectedRevision: number;
  expectedOrderRevision?: number;
}

export interface ShippingProgress {
  status: 'NotDispatched' | 'PartiallyDispatched' | 'FullyDispatched';
  dispatchedUnits: number;
  purchasedUnits: number;
  awaitingHandover: boolean;
  issueReported: boolean;
}

export interface ParcelEvidence {
  shipmentId: string;
  status: string;
  canRecord: boolean;
  history: {
    id: number;
    supersedesId: number | null;
    caseId: string | null;
    actorType: string;
    actorId: number | null;
    status: string;
    source: string;
    occurredAt: string | null;
    recordedAt: string;
    reason: string;
  }[];
}

export interface EvidenceRequest {
  kind: 'delivery-evidence';
  parcel: string;
  command: {
    commandId: string;
    expectedOrderRevision: number;
    expectedShipmentRevision: number;
    supersedesId: number | null;
    source: string;
    status: 'Verified' | 'Disputed';
    occurredAt: string | null;
    reason: string;
  };
}

export interface EvidenceReceipt { id: number; shipmentId: string; orderRevision: number }

export type ParcelRequest =
  | EvidenceRequest
  | { kind: 'begin-handover' | 'abort-handover' | 'unpack-void'; parcel: string; command: ParcelIdentity & {
      reason: string; token?: string; custodyVerified: boolean;
    } }
  | { kind: 'dispatch'; parcel: string; command: ParcelIdentity & {
      carrier: string; trackingNumber: string | null; handoverConfirmed: boolean; token?: string; reconciliation?: string;
    } }
  | { kind: 'dispatch-issue'; parcel: string; command: ParcelIdentity & { reason: string } }
  | { kind: 'remaining'; command: ParcelIdentity }
  | { kind: 'pack'; parcel: string; command: ParcelIdentity & { packedWeightGrams: number; packaging: string | null } }
  | { kind: 'manual'; parcel: string | null; command: ShipmentCommand };

export interface ShipmentCommand extends ParcelIdentity {
  reason: string;
  items: ShipmentQuantity[];
}

export interface CustodyReceipt {
  shipmentId: string;
  token: string | null;
  orderRevision: number;
}

export interface ShipmentAction {
  commandId: string;
  actorId: number;
  shipmentId: string;
  action: 'Created' | 'Voided' | 'Packed' | 'Dispatched' | 'DispatchIssue' | 'UnpackedAndVoided';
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
  pending?: number;
  cancelled?: number;
}

export interface ShipmentDetail {
  handoverToken?: string | null;
  handoverStartedAt?: string | null;
  reconciliationRequired?: boolean;
  id: string;
  state: 'Draft' | 'Voided' | 'Packed' | 'Dispatched';
  revision: number;
  service: string;
  createdAt: string;
  voidedAt: string | null;
  items: ShipmentQuantity[];
}

export interface ShipmentPlan {
  deliveryEvidenceEnabled?: boolean;
  deliveries?: ParcelEvidence[];
  custodyHistory?: {id:number; shipmentId:string; actorId:number; action:string; recordedAt:string; reason:string}[];
  orderRevision?: number;
  fenced?: boolean;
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
