import type { IAddress } from './address';

export interface SavedAddressRevision {
  id: number;
  revision: number;
}

export interface SavedAddress extends SavedAddressRevision {
  label: string | null;
  isDefaultShipping: boolean;
  isDefaultBilling: boolean;
  address: IAddress;
}

export interface CheckoutAddressSelection {
  shipping?: SavedAddressRevision;
  billing?: SavedAddressRevision;
}
