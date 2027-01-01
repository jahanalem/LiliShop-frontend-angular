import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, firstValueFrom, of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { AccountService } from 'src/app/core/services/account.service';
import { AddressBookService } from 'src/app/core/services/address-book.service';
import { BasketService } from 'src/app/core/services/basket.service';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { ShopCurrencyService } from 'src/app/core/services/shop-currency.service';
import { type CheckoutView, type DeliveryPlan, type ShippingQuoteView } from 'src/app/shared/models/checkout';
import { type SavedAddress } from 'src/app/shared/models/saved-address';
import { CheckoutComponent } from './checkout.component';

describe('D5b registered checkout view lifetime', () => {
  const address = (street: string) => ({
    firstName: 'Synthetic', lastName: 'Fixture', street, zipCode: '00000', city: 'Test', state: 'Test', countryCode: 'DE'
  });
  const saved = (street: string): SavedAddress => ({
    id: 8, label: null, revision: 1, isDefaultShipping: true, isDefaultBilling: false, address: address(street)
  });
  const principal = (id: number) => ({ id, token: 'test-' + id, role: 'Standard' });
  const view: CheckoutView = {
    id: 'accepted', attemptId: 'original', state: 'Ready', orderId: 1, currency: 'eur', subtotal: 10, shipping: 1,
    total: 11, reviewReason: null, expiresAt: '2027-01-02T00:00:00Z', billToAddress: address('Accepted billing')
  };
  const accepted: DeliveryPlan = {
    kind: 'saved', view, input: {
      basketId: 'fixture', deliveryMethodId: 2, lines: [{ productId: 4, productVariantId: 5, quantity: 1 }],
      shipToAddress: address('Accepted shipping'), billToAddress: view.billToAddress
    }
  };

  function setup() {
    const identity = new BehaviorSubject<ReturnType<typeof principal> | null>(principal(1));
    const defaults = new Subject<SavedAddress[]>();
    const plan = new Subject<DeliveryPlan>();
    const quote = new Subject<ShippingQuoteView>();
    const basket = { id: 'fixture', items: [{ id: 4, productVariantId: 5, quantity: 1, price: 10 }] };
    const api = {
      deliveryPlan: vi.fn().mockReturnValueOnce(plan).mockReturnValue(of({ kind: 'quoted' })),
      getShippingQuote: vi.fn(() => quote), prepareCheckout: vi.fn(), confirmation: vi.fn(), cancelSavedCheckout: vi.fn()
    };
    TestBed.configureTestingModule({ imports: [CheckoutComponent], providers: [
      { provide: AccountService, useValue: { currentUser$: identity, getUserAddress: () => of(address('Legacy')) } },
      { provide: AddressBookService, useValue: { list: vi.fn().mockReturnValueOnce(defaults).mockReturnValue(of([saved('New owner')])) } },
      { provide: CheckoutService, useValue: api },
      { provide: BasketService, useValue: { basket$: of(basket), basketTotal$: of(null), getCurrentBasketValue: () => basket } },
      { provide: TranslationService, useValue: { translate: (key: string) => key } },
      { provide: ShopCurrencyService, useValue: { currency: signal('eur') } }
    ] });
    TestBed.overrideComponent(CheckoutComponent, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(CheckoutComponent);
    const page = fixture.componentInstance;
    const shipping = page.shipping;
    const tick = () => { fixture.detectChanges(); TestBed.tick(); };
    const resolveDefaults = () => { defaults.next([saved('Current default')]); defaults.complete(); };
    tick();
    return { page, shipping, tick, api, defaults, resolveDefaults, identity, plan, quote };
  }

  it.each([true, false])('uses the accepted addresses instead of defaults when defaults arrive first=%s', defaultsFirst => {
    const { page, shipping, tick, resolveDefaults, api, plan } = setup();
    if (defaultsFirst) resolveDefaults();
    plan.next(accepted);
    if (!defaultsFirst) resolveDefaults();
    tick();
    expect(page.checkoutModel().address.street).toBe('Accepted shipping');
    expect(shipping.billing()?.street).toBe('Accepted billing');
    expect(shipping.shippingSelection()).toBeNull();
    expect(shipping.billingSelection()).toBeNull();
    expect(shipping.input()?.shipToAddress.street).toBe('Accepted shipping');
    expect(api.getShippingQuote).not.toHaveBeenCalled();
    expect(api.prepareCheckout).not.toHaveBeenCalled();
    expect(api.confirmation).not.toHaveBeenCalled();
  });

  it('keeps an edit and blocks payment when late acceptance does not match it', () => {
    const { page, shipping, plan, tick, resolveDefaults } = setup();
    page.checkoutForm.address().value.set(address('Edited'));
    page.checkoutForm.address().markAsDirty();
    resolveDefaults();
    plan.next(accepted);
    tick();
    expect(page.checkoutModel().address.street).toBe('Edited');
    expect(shipping.input()).toBeNull();
    expect(shipping.saved()?.view.attemptId).toBe('original');
  });

  it('forgets the model, saved billing, replay and flags at logout without cancelling a purchase', async () => {
    const { page, shipping, plan, api, identity, tick, resolveDefaults } = setup();
    resolveDefaults();
    plan.next(accepted);
    page.checkoutForm.payment.nameOnCard().value.set('Cardholder marker');
    page.checkoutForm.payment.nameOnCard().markAsDirty();
    shipping.cancellableId.set(view.id);
    shipping.reviewedId.set(view.id);
    shipping.separateFrom.set(view);
    shipping.savedAddressChanged.set(true);
    shipping.startsPaused.set(true);
    shipping.visited.set(true);
    tick();
    identity.next(null);
    expect(plan.observed).toBe(false);
    expect(page.checkoutModel().payment.nameOnCard).toBe('');
    expect(page.checkoutModel().address.street).toBe('');
    expect(page.checkoutForm().dirty()).toBe(false);
    expect(page.savedAddresses()).toEqual([]);
    expect(shipping.billing()).toBeNull();
    expect(shipping.saved()).toBeNull();
    expect(shipping.cancellableId()).toBeNull();
    expect(shipping.reviewedId()).toBeNull();
    expect(shipping.separateFrom()).toBeNull();
    expect(shipping.savedAddressChanged()).toBe(false);
    expect(shipping.startsPaused()).toBe(false);
    expect(shipping.visited()).toBe(false);
    expect(await firstValueFrom(shipping.restoredStatus$)).toBeNull();
    expect(api.deliveryPlan).toHaveBeenCalledOnce();
    expect(api.cancelSavedCheckout).not.toHaveBeenCalled();
    expect(api.prepareCheckout).not.toHaveBeenCalled();
  });

  it('cancels both address reads and the old owner plan, even when the owner returns', () => {
    const { page, shipping, defaults, resolveDefaults, plan, identity, tick } = setup();
    identity.next(principal(2));
    expect(defaults.observed).toBe(false);
    expect(plan.observed).toBe(false);
    identity.next(null);
    identity.next(principal(1));
    resolveDefaults();
    plan.next(accepted);
    tick();
    expect(page.checkoutModel().address.street).toBe('New owner');
    expect(page.savedAddresses().length).toBe(1);
    expect(shipping.saved()).toBeNull();
    expect(shipping.billing()).toBeNull();
  });

  it('cancels an old quote synchronously before any late saved-address error can mark the new owner', () => {
    const { shipping, plan, quote, tick, identity, resolveDefaults, api } = setup();
    resolveDefaults();
    plan.next({ kind: 'quoted' });
    shipping.visited.set(true);
    tick();
    expect(quote.observed).toBe(true);
    identity.next(principal(2));
    expect(quote.observed).toBe(false);
    quote.error({ error: { code: 'saved_address_changed' } });
    tick();
    expect(shipping.savedAddressChanged()).toBe(false);
    expect(api.getShippingQuote).toHaveBeenCalledOnce();
  });
});
