import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { of, throwError, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { CorrectionsService, Correction } from 'src/app/core/services/corrections.service';
import { OrderCorrectionsComponent } from 'src/app/shared/components/returns/order-corrections.component';
import { CorrectionsComponent } from './corrections.component';

describe('Invoice corrections',()=>{
  function setup() {
    const view = {invoiceId:9,enabled:true,issuance:true};
    const decide = vi.fn().mockReturnValue(of({}));
    const mine = vi.fn();
    TestBed.configureTestingModule({providers:[
      {provide:ActivatedRoute,useValue:{snapshot:{queryParamMap:{get:()=> '10'}}}},
      {provide:TranslationService,useValue:{translate:(key:string)=>key}},
      {provide:CorrectionsService,useValue:{desk:()=>of(view),decide,mine}}
    ]});
    const form = TestBed.createComponent(CorrectionsComponent).componentInstance;
    form.ngOnInit();
    form.choose('Ready','adjustment',2,'reference');
    form.reason = 'Correction';
    form.basis = 'Approval';
    form.period = '2026-10';
    form.effective = '2026-10-23';
    return {form,decide,mine,view};
  }
  it('requires an approved basis and explicit confirmation',()=>{
    const {form,decide} = setup();
    form.submit();
    form.verified = true;
    form.period = '';
    form.submit();
    expect(decide).not.toHaveBeenCalled();
    form.period = '2026-10';
    form.submit();
    expect(decide.mock.calls[0][2]).toMatchObject({invoiceId:9,expectedRevision:2,action:'Ready',period:'2026-10'});
    expect(decide.mock.calls[0][2]).not.toHaveProperty('grossMinor');
  });
  it('replays the exact command after an ambiguous response and invalidates a stale one',()=>{
    const {form,decide} = setup();
    decide.mockReturnValueOnce(throwError(()=>({status:503}))).mockReturnValueOnce(throwError(()=>({status:409})));
    form.verified = true;
    form.submit();
    form.reason = 'Different';
    form.submit();
    form.send(form.retry!);
    expect(decide.mock.calls[0]).toEqual(decide.mock.calls[1]);
    expect(form.retry).toBeUndefined();
    expect(form.view()).toBeNull();
  });
  it('protects disabled work and sends only the work revision for email review',()=>{
    const {form,view,decide} = setup();
    view.enabled = false;
    form.verified = true;
    form.submit();
    expect(decide).not.toHaveBeenCalled();
    view.enabled = true;
    form.choose('ConfirmedAbsent','adjustment',8,'COR');
    form.verified = true;
    form.reason = 'Trace proves rejection';
    form.submit();
    expect(decide.mock.calls[0][2]).toEqual({invoiceId:9,action:'ConfirmedAbsent',expectedRevision:8,
      commandId:expect.any(String),reason:form.reason});
  });
  it('discards late customer documents on order changes',()=>{
    const {mine} = setup();
    const previous = new Subject<Correction[]>();
    mine.mockReturnValueOnce(previous).mockReturnValueOnce(of([]));
    const list = TestBed.createComponent(OrderCorrectionsComponent).componentInstance;
    list.orderId = 77;
    list.ngOnChanges();
    list.orderId = 88;
    list.ngOnChanges();
    previous.next([{number:'Other order'} as Correction]);
    expect(list.docs()).toEqual([]);
  });
});
