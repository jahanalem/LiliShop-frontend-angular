import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { TaskTarget, WarehouseService } from 'src/app/core/services/warehouse.service';
import { WarehouseFormComponent } from './warehouse-form.component';

describe('C3 warehouse form', () => {
  function prepare(kind:TaskTarget['kind']) {
    const write = vi.fn().mockReturnValue(of({id:'saved',revision:4}));
    TestBed.configureTestingModule({providers:[
      {provide:WarehouseService,useValue:{write}},
      {provide:TranslationService,useValue:{translate:(key:string)=>key}}
    ]});
    const fixture = TestBed.createComponent(WarehouseFormComponent);
    const form = fixture.componentInstance;
    fixture.componentRef.setInput('target',{kind,detail:{id:'case',revision:3},
      line:{id:'item',available:1,productId:3,variantId:5},receipt:kind==='Inspect'?{id:'batch',unclassified:1}:undefined,
      decision:kind==='Retry'?{id:'work',revision:9}:undefined});
    Object.assign(form,{key:'test',quantity:1,reason:'Test',location:'A',evidence:'Reference',
      occurred:'2026-01-05T12:00',outcome:'Sellable',condition:'Test',verified:true,productId:3,variantId:5});
    fixture.detectChanges();
    return {form,write};
  }
  it('replays the exact scanner command after an uncertain result',()=>{
    const {form,write} = prepare('Receive');
    write.mockReturnValueOnce(throwError(()=>({status:503})));
    form.save();
    form.key = 'later edit';
    form.save();
    expect(write.mock.calls[0][1].receiptKey).toBe('test');
    expect(write.mock.calls[1][1]).toEqual(write.mock.calls[0][1]);
  });
  it('blocks unverified or mismatched sellable identity and excessive portions',()=>{
    const {form,write} = prepare('Inspect');
    form.verified = false;
    form.save();
    form.verified = true;
    form.variantId = 6;
    form.save();
    form.variantId = 5;
    form.quantity = 2;
    form.save();
    expect(write).not.toHaveBeenCalled();
    form.quantity = 1;
    form.save();
    expect(write.mock.calls[0][1]).toMatchObject({outcome:'Sellable',receiptId:'batch',caseItemId:'item',expectedRevision:3});
  });
  it('allows excess arrivals to reach server exception handling',()=>{
    const {form,write} = prepare('Receive');
    form.quantity = 3;
    form.save();
    expect(write.mock.calls[0][1].quantity).toBe(3);
  });
  it('retries by disposition revision without submitting any client inventory delta',()=>{
    const {form,write} = prepare('Retry');
    form.save();
    expect(write.mock.calls[0][1]).toEqual({commandId:expect.any(String),reason:'Test',expectedRevision:9,verified:true});
  });
});
