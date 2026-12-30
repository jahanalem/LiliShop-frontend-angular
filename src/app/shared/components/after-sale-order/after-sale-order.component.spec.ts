import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AfterSalesService } from 'src/app/core/services/after-sales.service';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { AfterSaleOrderComponent } from './after-sale-order.component';

describe('Order cancellations', () => {
  function setup() {
    const read = vi.fn().mockReturnValue(of({
      orderRevision: 7, canCancel: true, cases: [],
      lines: [{orderItemId: 44, name: 'Book', purchased: 5, dispatched: 2, cancelled: 1, pending: 1, available: 1}],
    }));
    const cancel = vi.fn();
    TestBed.configureTestingModule({providers: [
      { provide: TranslationService, useValue: {translate: (key:string) => key} },
      { provide: AfterSalesService, useValue: {read, cancel} },
    ]});
    const fixture = TestBed.createComponent(AfterSaleOrderComponent);
    fixture.componentRef.setInput('orderId', 7001);
    fixture.detectChanges();
    const ui = fixture.componentInstance;
    ui.units[44] = 1;
    ui.reason = '  Test  ';
    ui.confirmed = true;
    return {read, cancel, ui, fixture};
  }

  it('only allows confirmed whole units within the server limit', () => {
    const {ui, cancel} = setup();
    expect(ui.valid()).toBe(true);
    for (const q of [0, -1, 0.5, 2, NaN]) {
      ui.units[44] = q;
      ui.submit();
    }
    ui.units[44] = 1;
    ui.confirmed = false;
    ui.submit();
    expect(cancel).not.toHaveBeenCalled();
  });

  it('freezes the command across uncertainty and reloads after acknowledgement', () => {
    const {ui, read, cancel} = setup();
    cancel.mockReturnValueOnce(throwError(() => ({status:503}))).mockReturnValueOnce(of({caseId:'case'}));
    ui.submit();
    expect(ui.locked()).toBe(true);
    ui.reason = 'Different';
    ui.submit();
    expect(cancel.mock.calls[0]).toEqual([7001, false, {
      commandId: expect.any(String), expectedOrderRevision: 7, reason: 'Test', items: [{orderItemId:44,quantity:1}],
    }]);
    expect(cancel.mock.calls[1]).toEqual(cancel.mock.calls[0]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(ui.valid()).toBe(false);
  });

  it('requires a new choice after a stale revision and clears data on lost access', () => {
    const {ui, cancel, read} = setup();
    cancel.mockReturnValue(throwError(() => ({status:409})));
    ui.submit();
    expect(ui.error()).toBe('CaseChanged');
    expect(ui.retry()).toBeNull();
    expect(ui.confirmed).toBe(false);
    read.mockReturnValue(throwError(() => ({status:404})));
    ui.load();
    expect(ui.data()).toBeNull();
    expect(ui.valid()).toBe(false);
  });
});
