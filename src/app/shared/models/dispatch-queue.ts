export const DISPATCH_STATES = ['ReadyForPacking', 'PartiallyAllocated', 'FullyAllocated', 'RequiresAttention'] as const;

export interface DispatchQuery {
  search: string;
  state: string;
  direction: string;
  after: number | null;
}

export interface DispatchRow {
  orderId: number;
  state: typeof DISPATCH_STATES[number];
  checkoutState: string | null;
  fulfillmentState: string | null;
  blockReason: string | null;
  countryCode: string | null;
  service: string | null;
  purchased: number;
  fulfilled: number;
  allocated: number;
  available: number | null;
  draftCount: number;
  packedCount: number;
}

export interface DispatchPage {
  data: DispatchRow[];
  nextAfter: number | null;
}
