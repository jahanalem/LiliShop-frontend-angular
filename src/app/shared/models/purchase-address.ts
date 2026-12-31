import type { IAddress } from './address';
import { normalizeDeliveryCountryCode } from './delivery-country';

export function emptyAddress(): IAddress {
  return { firstName: '', lastName: '', street: '', city: '', state: '', zipCode: '', countryCode: '' };
}

export function destination(address: IAddress) {
  return {
    firstName: address.firstName.trim(), lastName: address.lastName.trim(), street: address.street.trim(),
    city: address.city.trim(), state: address.state.trim(), zipCode: address.zipCode.trim(),
    countryCode: normalizeDeliveryCountryCode(address.countryCode),
  };
}

export function validAddress(address: IAddress): boolean {
  const clean = destination(address);
  return clean.countryCode === 'DE' && Object.values(clean).every(value => !!value);
}

export function sameBilling(a?: IAddress | null, b?: IAddress | null): boolean {
  if (!a || !b) return a == null && b == null;
  return JSON.stringify(destination(a)) === JSON.stringify(destination(b));
}
