import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { OperationsService } from 'src/app/core/services/operations.service';
import { OrderParcelsComponent } from './order-parcels.component';

describe('Physical handover', () => {
  function setup(token?: string) {
    const parcel = { id:'parcel', state:'Packed', handoverToken:token, reconciliationRequired:!!token };
    const plan = { orderId:12, revision:4, orderRevision:8, fenced:true, parcels:[parcel], history:[], lines:[] };
    const shipments = vi.fn().mockReturnValue(of(plan));
    const changeShipment = vi.fn();
    TestBed.configureTestingModule({providers:[
      {provide:TranslationService, useValue:{translate:(k:string) => k}},
      {provide:OperationsService, useValue:{shipments,changeShipment}},
    ]});
    const ui = TestBed.createComponent(OrderParcelsComponent).componentInstance;
    ui.orderId = 12;
    ui.load();
    return {ui, changeShipment, shipments};
  }

  it('requires a begin receipt and replays both revisions after connection loss', () => {
    const {ui, changeShipment, shipments} = setup();
    changeShipment.mockReturnValueOnce(throwError(() => ({status:0}))).mockReturnValueOnce(of({token:'proof'}));
    ui.startHandover('parcel');
    ui.carrier = 'Test';
    ui.confirmed = true;
    ui.saveHandover();
    expect(changeShipment).not.toHaveBeenCalled();
    ui.startCustody('parcel','begin-handover');
    ui.confirmed = true;
    ui.reason = 'In warehouse';
    ui.saveCustody();
    ui.retryCommand();
    expect(changeShipment.mock.calls[0][1].command).toMatchObject({expectedRevision:4, expectedOrderRevision:8, custodyVerified:true});
    expect(changeShipment.mock.calls[1]).toEqual(changeShipment.mock.calls[0]);
    expect(shipments).toHaveBeenCalledTimes(2);
  });

  it('requires explicit physical evidence for reconciliation and reloads on conflict', () => {
    const {ui, changeShipment} = setup('proof');
    changeShipment.mockReturnValue(throwError(() => ({status:409})));
    ui.startHandover('parcel');
    ui.carrier = 'Test';
    ui.confirmed = true;
    ui.saveHandover();
    expect(changeShipment).not.toHaveBeenCalled();
    ui.reason = 'Verified with carrier';
    ui.saveHandover();
    expect(changeShipment.mock.calls[0][1].command).toMatchObject({token:'proof', reconciliation:'Verified with carrier'});
    expect(ui.message()).toBe('ParcelConflict');
    expect(ui.retry()).toBeNull();
  });

  it('never sends an unverified abort', () => {
    const {ui, changeShipment} = setup('proof');
    ui.startCustody('parcel','abort-handover');
    ui.reason = 'Still in warehouse';
    ui.saveCustody();
    expect(changeShipment).not.toHaveBeenCalled();
  });
});
