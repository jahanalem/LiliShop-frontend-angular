import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BreadcrumbService } from 'xng-breadcrumb';
import { BehaviorSubject } from 'rxjs';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { AccountService } from 'src/app/core/services/account.service';
import { AuthorizationService } from 'src/app/core/services/authorization.service';
import { USER_LAYOUT_ROUTES } from '../user-layout.routes';

@Component({ template: 'Sign in' })
class LoginPage {}

describe('Customer shipping', () => {
  const order = {
    id: 12, status: 'PaymentReceived', orderDate: '2026-10-23T09:00:00Z', orderItems: [], shipToAddress: {},
    currency: 'eur', subtotal: 60, shippingPrice: 6.25, total: 66.25,
  };
  const parcel = {
    dispatchedAt: '2026-10-24T11:00:00Z', carrier: 'Test carrier', trackingNumber: '00123',
    items: [{ productName: 'Coat', variantDescription: 'Brown', sku: 'M-BR', quantity: 1 }],
  };
  let http: HttpTestingController;
  let identity:BehaviorSubject<{id:number}|null>;
  function configure(authenticated = true) {
    identity=new BehaviorSubject<{id:number}|null>(authenticated ? {id:1}:null);
    const route = USER_LAYOUT_ROUTES[0].children!.find(r => r.path === 'orders')!;
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(), provideHttpClientTesting(),
      provideRouter([route, { path: 'account/login', component: LoginPage }, { path: '', component: LoginPage }]),
      { provide: AccountService, useValue: { currentUser$: identity } },
      { provide: AuthorizationService, useValue: {} },
      { provide: BreadcrumbService, useValue: { set: vi.fn() } },
      { provide: TranslationService, useValue: { translate: (key: string) => key } },
    ] });
    http = TestBed.inject(HttpTestingController);
  }

  function read(suffix = '') {
    return http.expectOne(r => r.url.endsWith('/orders' + suffix) && r.method === 'GET');
  }

  afterEach(() => http.verify());

  it('requires authentication before reading any parcel information', async () => {
    configure(false);
    const h = await RouterTestingHarness.create('/');
    await h.navigateByUrl('/orders/12');
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toContain('/account/login');
    http.expectNone(r => r.url.includes('/orders'));
  });

  it('shows shipping independently of payment in a single list request, including historical orders', async () => {
    configure();
    const h = await RouterTestingHarness.create('/orders');
    read().flush(['NotDispatched', 'PartiallyDispatched', 'FullyDispatched', null].map((shippingStatus, id) =>
      ({ ...order, id: id + 1, shippingStatus })));
    h.detectChanges();
    const rows = Array.from(h.routeNativeElement!.querySelectorAll('mat-row'), row => row.textContent);
    expect(rows).toHaveLength(4);
    ['NotDispatched', 'PartiallyDispatched', 'FullyDispatched', 'HistoryUnavailable'].forEach((value, i) => {
      expect(rows[i]).toContain('Orders.' + value);
      expect(rows[i]).toContain('PaymentReceived');
    });
  });

  it('keeps a pending payment reachable from My Orders independently of the active basket', async () => {
    configure();
    const h = await RouterTestingHarness.create('/orders/12');
    read('/12').flush({ ...order, status: 'Pending', paymentStatusCheckoutId: 'earlier' });
    read('/12/invoice').flush(null);
    h.detectChanges();
    expect(h.routeNativeElement?.querySelector('a[href="/checkout/success?checkout=earlier"]')).toBeTruthy();
    http.expectNone(r => r.method !== 'GET');
  });

  it('keeps the accepted amount and distinguishes separate dispatches without claiming delivery', async () => {
    configure();
    const h = await RouterTestingHarness.create('/orders/12');
    read('/12').flush({ ...order, shippingStatus: 'PartiallyDispatched', parcels: [parcel] });
    read('/12/invoice').flush(null);
    h.detectChanges();
    const page = () => h.routeNativeElement!.querySelector('.shipping-progress')!;
    for (const text of ['Orders.PartiallyDispatched', 'Test carrier', '00123', '2026', '1 × Coat', 'Brown', 'M-BR'])
      expect(page().textContent).toContain(text);
    expect(h.routeNativeElement!.querySelector('app-order-totals')?.textContent).toContain('€66.25');

    await h.navigateByUrl('/orders/13');
    read('/13').flush({ ...order, id: 13, shippingStatus: 'FullyDispatched',
      parcels: [parcel, { ...parcel, carrier: 'Collection', trackingNumber: null }] });
    read('/13/invoice').flush(null);
    h.detectChanges();
    expect(page().querySelectorAll('section')).toHaveLength(2);
    expect(page().textContent).toContain('Orders.FullyDispatched');
    expect(page().textContent).not.toMatch(/delivered/i);
    expect(page().querySelectorAll('section')[1].textContent).not.toContain('TrackingNumber');
  });

  it('clears stale tracking and cancels pending requests when switching to another or forbidden order', async () => {
    configure();
    const h = await RouterTestingHarness.create('/orders/12');
    read('/12').flush({ ...order, shippingStatus: 'FullyDispatched', parcels: [parcel] });
    const invoice = read('/12/invoice');
    h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('00123');
    await h.navigateByUrl('/orders/13');
    expect(invoice.cancelled).toBe(true);
    expect(h.routeNativeElement?.textContent).not.toContain('00123');
    const pending = read('/13');
    await h.navigateByUrl('/orders/14');
    expect(pending.cancelled).toBe(true);
    read('/14').flush({}, { status: 404, statusText: 'Not Found' });
    h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('Orders.OrderUnavailable');
    expect(h.routeNativeElement?.textContent).not.toContain('00123');
  });

  it('drops a mismatched child invoice and clears the order when identity changes',async()=>{
    configure();
    const h=await RouterTestingHarness.create('/orders/12');
    read('/12').flush({...order,shippingStatus:'FullyDispatched',parcels:[parcel]});
    read('/12/invoice').flush({orderId:13,invoiceNumber:'WRONG-INVOICE'});
    h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('00123');
    expect(h.routeNativeElement?.textContent).not.toContain('WRONG-INVOICE');
    identity.next({id:2});
    h.detectChanges();
    expect(h.routeNativeElement?.textContent).not.toContain('00123');
    expect(h.routeNativeElement?.textContent).toContain('Orders.OrderUnavailable');
  });

  it('cancels a pending customer invoice on logout',async()=>{
    configure();
    const h=await RouterTestingHarness.create('/orders/12');
    read('/12').flush(order);
    const pending=read('/12/invoice');
    identity.next(null);
    expect(pending.cancelled).toBe(true);
    h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('Orders.OrderUnavailable');
  });

  it('handles a historical response without shipping fields or an invoice', async () => {
    configure();
    const h = await RouterTestingHarness.create('/orders/12');
    read('/12').flush(order);
    read('/12/invoice').flush(null);
    h.detectChanges();
    expect(h.routeNativeElement?.textContent).toContain('Orders.HistoryUnavailable');
    expect(h.routeNativeElement?.querySelector('.shipping-progress section')).toBeNull();
  });
});
