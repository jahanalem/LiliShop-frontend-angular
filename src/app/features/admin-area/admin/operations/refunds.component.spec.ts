import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { CustomerRefund, RefundDesk, RefundsService } from 'src/app/core/services/refunds.service';
import { FinanceService } from 'src/app/core/services/finance.service';
import { OrderRefundsComponent } from 'src/app/shared/components/returns/order-refunds.component';
import { RefundsComponent } from './refunds.component';

describe('Refund decisions',()=>{
  function setup() {
    const view:RefundDesk = {orderId:10,revision:'original',submission:true,reconciliation:true,issue:null,
      repayBy:null,capturedMinor:6000,heldMinor:4000,externalMinor:0,successfulMinor:0,rawRemainingMinor:2000,
      adjustments:[{id:'adjustment',reference:'a1',cashState:'Reserved',cashMinor:4000,documentState:'Review',
        actions:['Submit'],attempts:[]}],external:[],history:[]};
    const decide = vi.fn().mockReturnValue(of({eventId:33,action:'Submit'}));
    const desk = vi.fn().mockReturnValue(of(view));
    const mine = vi.fn();
    const progress = vi.fn().mockReturnValue(of({hasOutstandingReservation:true}));
    TestBed.configureTestingModule({providers:[
      {provide:ActivatedRoute,useValue:{snapshot:{queryParamMap:{get:()=> '10'}}}},
      {provide:TranslationService,useValue:{translate:(key:string)=>key}},
      {provide:RefundsService,useValue:{desk,decide,mine}},
      {provide:FinanceService,useValue:{progress}}
    ]});
    const form = TestBed.createComponent(RefundsComponent).componentInstance;
    form.ngOnInit();
    return {form,decide,desk,view,item:view.adjustments[0],mine,progress};
  }

  it('submits only an explicitly reviewed authoritative reference and revision',()=>{
    const {form,item,decide} = setup();
    form.authorize();
    form.choose('Submit',item);
    form.authorize();
    form.reason = 'Reviewed';
    form.authorize();
    expect(decide).not.toHaveBeenCalled();
    form.verified = true;
    form.authorize();
    expect(decide).toHaveBeenCalledExactlyOnceWith(10,{commandId:expect.any(String),expectedRevision:'original',
      adjustmentId:'adjustment',action:'Submit',reason:'Reviewed'});
  });
  it('blocks forged obligations, unsupported actions, negative exposure and paused submissions',()=>{
    const {form,item,view} = setup();
    expect(form.allowed('Replace',item)).toBe(false);
    expect(form.allowed('Submit',{...item})).toBe(false);
    view.rawRemainingMinor = -1;
    expect(form.allowed('Submit',item)).toBe(false);
    view.rawRemainingMinor = 2000;
    view.issue = 'disputed';
    expect(form.allowed('Submit',item)).toBe(false);
    view.issue = null;
    view.submission = false;
    expect(form.allowed('Submit',item)).toBe(false);
    expect(form.allowed('Reconcile',null)).toBe(true);
    view.reconciliation = false;
    expect(form.allowed('Reconcile',null)).toBe(false);
  });
  it.each(['paypal_exposure','paypal_window','paypal_failure','adverse_change'])(
    'D1c explains %s and permits reconciliation without a new submission',issue=>{
      const {form,item,view} = setup();
      view.issue = issue;
      expect(form.issueText(issue)).toMatch(/PayPal|Adverse payment/);
      expect(form.allowed('Submit',item)).toBe(false);
      expect(form.allowed('Replace',item)).toBe(false);
      expect(form.allowed('Reconcile',null)).toBe(true);
      vi.spyOn(TestBed.inject(TranslationService),'translate').mockReturnValue('Prüfung erforderlich');
      expect(form.issueText(issue)).toBe('Prüfung erforderlich');
      expect(form.issueText('other_code')).toBe('other_code');
    });
  it('only replays an ambiguous command with its original identity and drops stale authority',()=>{
    const {form,item,decide} = setup();
    decide.mockReturnValueOnce(throwError(()=>({status:503}))).mockReturnValueOnce(throwError(()=>({status:409})));
    form.choose('Submit',item);
    form.reason = 'Reviewed';
    form.verified = true;
    form.authorize();
    form.reason = 'Different';
    form.authorize();
    expect(decide).toHaveBeenCalledTimes(1);
    form.send();
    expect(decide.mock.calls[0]).toEqual(decide.mock.calls[1]);
    expect(form.desk()).toBeNull();
    expect(form.retry).toBeUndefined();
    expect(form.error()).toBe('RefundChanged');
  });
  it('requires an explicit observed local record for external linking',()=>{
    const {form,item,view,decide} = setup();
    item.actions = ['Match'];
    view.external = [{id:'local-id',number:null,state:'External',amountMinor:4000,firstSendAt:null,
      deadline:null,observedAt:null,nextAt:null,sendCount:0,issue:null}];
    form.choose('Match',item);
    form.reason = 'Trace WP9';
    form.verified = true;
    form.authorize();
    form.externalId = 'unknown';
    form.authorize();
    expect(decide).not.toHaveBeenCalled();
    form.externalId = 'local-id';
    form.authorize();
    expect(decide).toHaveBeenCalledExactlyOnceWith(10,{commandId:expect.any(String),expectedRevision:'original',
      adjustmentId:'adjustment',externalId:'local-id',action:'Match',reason:'Trace WP9'});
  });
  it('never sends a second command during an active request',()=>{
    const {form,decide} = setup();
    const result = new Subject();
    decide.mockReturnValue(result);
    form.choose('Reconcile',null);
    form.reason = 'Review';
    form.verified = true;
    form.authorize();
    form.send();
    expect(decide).toHaveBeenCalledExactlyOnceWith(10,{commandId:expect.any(String),expectedRevision:'original',
      adjustmentId:null,action:'Reconcile',reason:'Review'});
  });
  it('never renders a response for the wrong order',()=>{
    const {form,desk} = setup();
    form.open(9);
    expect(desk).toHaveBeenCalledWith(9);
    expect(form.desk()).toBeNull();
    expect(form.error()).toBe('RefundChanged');
  });
  it('uses only owner-scoped data and discards late responses from the previous order',()=>{
    const {mine,progress} = setup();
    const prev = new Subject<CustomerRefund[]>();
    mine.mockReturnValueOnce(prev).mockReturnValueOnce(of([{reference:'mine',state:'Confirmed',amountMinor:1}]));
    const card = TestBed.createComponent(OrderRefundsComponent).componentInstance;
    card.orderId = 10;
    card.ngOnChanges();
    card.orderId = 11;
    card.ngOnChanges();
    prev.next([{reference:'other',state:'Reserved',amountMinor:500}]);
    expect(card.items()).toEqual([{reference:'mine',state:'Confirmed',amountMinor:1}]);
    expect(progress).not.toHaveBeenCalled();
  });
});
