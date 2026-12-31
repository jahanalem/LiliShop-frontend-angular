import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { of, throwError } from 'rxjs';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { OperationsService } from 'src/app/core/services/operations.service';
import { EvidenceRequest } from 'src/app/shared/models/shipments';
import { OrderParcelsComponent } from './order-parcels.component';
import { ParcelDeliveryComponent } from './parcel-delivery.component';

describe('Parcel delivery evidence', () => {
  const view = { shipmentId:'parcel', status:'Verified', canRecord:true, history:[
    {id:25, status:'Verified', reason:'internal record', actorType:'Admin', source:'CarrierProof'}
  ] };
  const parcel = { id:'parcel', revision:3, state:'Dispatched', items:[] };

  function editor(enabled = true) {
    TestBed.configureTestingModule({providers:[
      {provide:TranslationService, useValue:{translate:(key:string) => key}},
    ]});
    const fixture = TestBed.createComponent(ParcelDeliveryComponent);
    for (const [name,value] of Object.entries({parcel,proof:view,enabled,locked:false,revision:7}))
      fixture.componentRef.setInput(name,value);
    fixture.detectChanges();
    const writes: EvidenceRequest[] = [];
    const ui = fixture.componentInstance;
    ui.save.subscribe(value => writes.push(value));
    return {ui,writes,fixture};
  }

  it('keeps history and hides the editor while disabled', () => {
    const {fixture,ui,writes} = editor(false);
    expect(fixture.nativeElement.textContent).toContain('internal record');
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
    ui.status = 'Disputed';
    ui.reason = 'investigation';
    ui.submit();
    expect(writes).toEqual([]);
  });

  it('requires an explicit reason, source and time and binds corrections to the visible head', () => {
    const {ui,writes} = editor();
    ui.submit();
    ui.reason = 'correct receipt';
    ui.submit();
    ui.source = 'CarrierProof';
    ui.submit();
    expect(writes).toEqual([]);
    ui.occurred = '2026-10-25T13:30';
    ui.submit();
    expect(writes[0].command).toMatchObject({expectedOrderRevision:7, expectedShipmentRevision:3, supersedesId:25,
      source:'CarrierProof', reason:'correct receipt', occurredAt:new Date(ui.occurred).toISOString()});
  });

  it('does not copy the previously entered occurrence into a dispute or submit while locked', () => {
    const {ui,writes,fixture} = editor();
    ui.status = 'Disputed';
    ui.occurred = '2026-10-25T13:30';
    ui.reason = '   ';
    ui.submit();
    ui.reason = 'contested receipt';
    ui.submit();
    fixture.componentRef.setInput('locked',true);
    ui.submit();
    expect(writes).toHaveLength(1);
    expect(writes[0].command).toMatchObject({status:'Disputed',source:'Investigation',occurredAt:null});
  });

  it('replays a lost response exactly and reloads conflicting evidence without another mutation', () => {
    const plan = {orderId:12, orderRevision:7, parcels:[parcel], deliveries:[view], deliveryEvidenceEnabled:true};
    const shipments = vi.fn().mockReturnValue(of(plan));
    const changeShipment = vi.fn().mockReturnValueOnce(throwError(()=>({status:503})))
      .mockReturnValueOnce(throwError(()=>({status:409})));
    TestBed.configureTestingModule({providers:[
      {provide:TranslationService,useValue:{translate:(key:string)=>key}},
      {provide:OperationsService,useValue:{shipments,changeShipment}},
    ]});
    const ui = TestBed.createComponent(OrderParcelsComponent).componentInstance;
    ui.orderId = 12;
    ui.load();
    const request: EvidenceRequest = {kind:'delivery-evidence',parcel:'parcel',command:{
      commandId:crypto.randomUUID(),expectedOrderRevision:7,expectedShipmentRevision:3,supersedesId:25,
      status:'Disputed',source:'Investigation',reason:'contested receipt',occurredAt:null}};
    ui.record(request);
    ui.record(request);
    expect(changeShipment).toHaveBeenCalledTimes(1);
    ui.retryCommand();
    expect(changeShipment.mock.calls[0]).toEqual(changeShipment.mock.calls[1]);
    expect(ui.message()).toBe('RParcelConflict');
    expect(shipments).toHaveBeenCalledTimes(2);
    expect(ui.retry()).toBeNull();
  });
});
