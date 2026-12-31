import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { FinanceService, FinancialView } from 'src/app/core/services/finance.service';
import { FinanceComponent } from './finance.component';

describe('C4a finance', () => {
  function prepare() {
    const view:FinancialView = {orderId:10,revision:'original',enabled:true,reservationsEnabled:true,block:null,
      cash:null,invoiceNumber:null,cases:[],history:[],events:[],voidableId:null,urgent:false,
      sources:[{budget:{component:'Units',sourceOrdinal:0,rateBps:1900,originalMinor:2000,
        creditedMinor:0,available:[{firstUnit:0,quantity:1,remainingMinor:2000}]},
        orderItemId:31,invoiceLineId:null,name:'Book',purchased:1,listUnitMinor:2100,unitMinor:2000,productDiscountMinor:100,
        orderDiscountMinor:0,originalNetMinor:1681,originalTaxMinor:319}]};
    const preview = vi.fn().mockReturnValue(of({view,previewHash:'allocation',items:[],totalMinor:100}));
    const write = vi.fn().mockReturnValue(of({action:'Authorized'}));
    TestBed.configureTestingModule({providers:[
      {provide:ActivatedRoute,useValue:{snapshot:{queryParamMap:convertToParamMap({order:'10'})}}},
      {provide:TranslationService,useValue:{translate:(key:string)=>key}},
      {provide:FinanceService,useValue:{preview,write}}
    ]});
    const form = TestBed.createComponent(FinanceComponent).componentInstance;
    form.ngOnInit();
    form.draft = {remedyKey:'ref',kind:'Concession',caseId:null,reason:'Test',policyReference:'Synthetic',selections:[]};
    form.ranges[0].amount = 100;
    form.add(form.ranges[0]);
    form.requestPreview();
    form.confirmed = true;
    return {form,write,preview};
  }

  it('sends only reviewed instructions, a revision and a stable command identity',()=>{
    const {form,write} = prepare();
    form.authorize();
    const [order,action,cmd] = write.mock.calls[0];
    expect(order).toBe(10);
    expect(action).toBe('authorize');
    expect(Object.keys(cmd).sort()).toEqual(['commandId','expectedRevision','previewHash','remedy']);
    expect(cmd).toMatchObject({expectedRevision:'original',previewHash:'allocation'});
    expect(cmd.remedy.selections[0]).toMatchObject({component:'Price',amountMinor:100,firstUnit:0,quantity:1});
  });
  it('invalidates an edited allocation even if the form change handler was bypassed',()=>{
    const {form,write} = prepare();
    form.draft.selections[0].amountMinor = 101;
    form.authorize();
    expect(write).not.toHaveBeenCalled();
    expect(form.preview()).toBeNull();
  });
  it('requires a new review after a rejected revision',()=>{
    const {form,write} = prepare();
    write.mockReturnValueOnce(throwError(()=>({status:409})));
    form.authorize();
    expect(form.error()).toBe('FChanged');
    expect(form.retry).toBeUndefined();
    expect(form.confirmed).toBe(false);
    form.authorize();
    expect(write).toHaveBeenCalledTimes(1);
  });
  it('retains the original command and payload after a lost response',()=>{
    const {form,write} = prepare();
    write.mockReturnValueOnce(throwError(()=>({status:503})));
    form.authorize();
    form.draft.reason='unreviewed';
    expect(form.error()).toBe('FUnknown');
    form.resend();
    expect(write.mock.calls[1]).toEqual(write.mock.calls[0]);
    expect(write.mock.calls[1][2].remedy.reason).toBe('Test');
  });
  it('keeps negative or disputed headroom blocked',()=>{
    const {form,write} = prepare();
    form.view()!.block = 'negative_headroom';
    form.authorize();
    expect(write).not.toHaveBeenCalled();
    expect(form.preview()).toBeNull();
  });
  it('rejects fractional cents and unlinked cancellation lines',()=>{
    const {form} = prepare();
    form.changed(true);
    form.ranges[0].amount=1.5;
    form.add(form.ranges[0]);
    form.draft.kind='Cancellation';
    form.add(form.ranges[0]);
    expect(form.draft.selections).toEqual([]);
  });
  it('requires withdrawal proof and explicit confirmation',()=>{
    const {form,write} = prepare();
    form.view()!.voidableId='held';
    form.withdraw();
    expect(write).not.toHaveBeenCalled();
    form.proof='evidence';
    form.note='approved';
    form.withdrawn=true;
    form.withdraw();
    expect(write.mock.calls[0][1]).toBe('held/withdraw');
    expect(write.mock.calls[0][2]).toMatchObject({expectedRevision:'original',withdrawalReference:'evidence'});
  });
});
