import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { ReturnsService, units, within } from 'src/app/core/services/returns.service';
import { DeclarationComponent } from './declaration.component';
import { ReturnDetailComponent } from './return-detail.component';

describe('C2b declarations', () => {
  function setup() {
    const policy = signal({enabled:true, voluntary:false, revision:'TEST', content:'Example <b>only</b>'});
    const submit = vi.fn().mockReturnValue(of({reference:'receipt',receivedAt:'2026-07-14T11:00:00Z'}));
    TestBed.configureTestingModule({providers:[
      {provide:ReturnsService,useValue:{language:'de',policy,submit}},
      {provide:TranslationService,useValue:{translate:(key:string)=>key}}
    ]});
    const fixture = TestBed.createComponent(DeclarationComponent);
    return {fixture, form:fixture.componentInstance, policy, submit};
  }

  it('renders plain text and waits for explicit confirmation', async () => {
    const {fixture,form,submit} = setup();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('b')).toBeNull();
    expect(fixture.nativeElement.querySelector('select')).toBeNull();
    await form.confirm();
    form.statement = '  Original  ';
    form.prepare();
    expect(submit).not.toHaveBeenCalled();
    await form.confirm();
    await form.confirm();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).toMatchObject({kind:'Withdrawal',confirmed:true,statement:'  Original  '});
    expect(form.receipt()?.reference).toBe('receipt');
  });

  it('replays the reviewed payload after a lost response', async () => {
    const {form,submit} = setup();
    submit.mockReturnValueOnce(throwError(()=>({status:503})));
    form.prepare();
    await form.confirm();
    expect(form.error()).toBe('Uncertain');
    form.contract = 'Ignore later edits';
    await form.confirm();
    expect(submit.mock.calls[1][0]).toEqual(submit.mock.calls[0][0]);
    expect(submit.mock.calls[1][0].contract).toBe('');
  });

  it('hides intake when disabled and hides unapproved voluntary policies', () => {
    const {fixture,policy} = setup();
    fixture.componentRef.setInput('orderId',42);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('option[value="Voluntary"]')).toBeNull();
    policy.update(p=>({...p,enabled:false}));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button')).toBeNull();
  });

  it('keeps split parcel quantities distinct and validates integer bounds', () => {
    const lines = ['a','b'].map(shipmentId=>({shipmentId,orderItemId:4,name:'Test',dispatched:2,available:1}));
    expect(within(lines,{'a/4':2})).toBe(false);
    expect(within(lines,{'a/4':0.5})).toBe(false);
    expect(units(lines,{'b/4':1})).toEqual([{shipmentId:'b',orderItemId:4,quantity:1}]);
  });

  it('does not expose verification controls to an owner', () => {
    setup();
    const fixture = TestBed.createComponent(ReturnDetailComponent);
    fixture.componentRef.setInput('detail',{orderId:42,kind:'Defect',state:'Requested',route:'Defect',
      items:[],evidence:[],history:[],notices:[]});
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('option[value="Verified"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('option[value="Sending"]')).toBeTruthy();
  });
});
