import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { LanguageService } from 'src/app/core/services/language.service';
import { HANDLE_ERROR_LOCALLY } from 'src/app/core/interceptors/local-error-handling';
import { ProductRelationsEditorComponent } from 'src/app/features/admin-area/admin/products/edit-product/product-relations-editor.component';
import { RelatedProductsComponent } from './related-products.component';

describe('D4 product relationships', () => {
  let http:HttpTestingController;
  const culture = signal('en');
  const offer = {id:8,name:'Test shirt',price:25,previousPrice:30,from:true,currency:'eur',pictureUrl:''};
  const item = {id:8,name:'Test shirt',active:true,available:true};

  beforeEach(() => {
    culture.set('en');
    TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting(),provideRouter([]),
      {provide:TranslationService,useValue:{translate:(key:string)=>key}},
      {provide:LanguageService,useValue:{currentCode:culture}}]});
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(()=>http.verify());
  const request = (end:string) => http.expectOne(r=>r.url.endsWith('/products/'+end));

  it('uses the offered price and hides empty sections on error or disablement',()=>{
    const f = TestBed.createComponent(RelatedProductsComponent);
    f.componentRef.setInput('product',1);
    f.detectChanges();
    request('1/related').flush({similar:[offer],complementary:[]});
    f.detectChanges();
    expect(f.nativeElement.querySelectorAll('section')).toHaveLength(1);
    expect(f.nativeElement.textContent).toContain('From');
    expect(f.nativeElement.querySelector('strong').textContent).toContain('25');
    expect(f.nativeElement.querySelector('s').textContent).toContain('30');
    expect(f.nativeElement.querySelector('a').getAttribute('href')).toBe('/shop/8');
    f.componentRef.setInput('product',2);
    f.detectChanges();
    const failure = request('2/related');
    expect(failure.request.context.get(HANDLE_ERROR_LOCALLY)).toBe(true);
    failure.flush({}, {status:503,statusText:'Unavailable'});
    f.detectChanges();
    expect(f.nativeElement.querySelector('section')).toBeNull();
    culture.set('fa');
    f.detectChanges();
    request('2/related').flush({similar:[],complementary:[]});
    f.detectChanges();
    expect(f.nativeElement.querySelector('section')).toBeNull();
  });

  it('cancels stale navigation and language requests and isolates customer facing labels',()=>{
    const f = TestBed.createComponent(RelatedProductsComponent);
    f.componentRef.setInput('product',1);
    f.detectChanges();
    const first = request('1/related');
    culture.set('ar');
    f.detectChanges();
    expect(first.cancelled).toBe(true);
    const second = request('1/related');
    f.componentRef.setInput('product',3);
    f.detectChanges();
    expect(second.cancelled).toBe(true);
    request('3/related').flush({similar:[],complementary:[{...offer,name:'قميص',from:false,previousPrice:null}]});
    f.detectChanges();
    expect(f.nativeElement.querySelector('h2').textContent).toBe('Goes well with');
    expect(f.nativeElement.querySelector('bdi').textContent).toBe('قميص');
    expect(f.nativeElement.querySelector('s')).toBeNull();
  });

  it('prevents duplicates, orders a complete set and fences stale updates until reload',()=>{
    const f = TestBed.createComponent(ProductRelationsEditorComponent);
    f.componentRef.setInput('product',1);
    f.detectChanges();
    request('1/relations').flush({sourceProductId:1,revision:3,items:[]});
    const editor = f.componentInstance;
    editor.query = 'shirt';
    editor.search();
    request('1/relations/search').flush([item]);
    editor.add(item);
    editor.kind = 'Complementary';
    editor.add(item);
    editor.add({...item,id:1});
    editor.add({...item,id:9,available:false});
    editor.move(1,-1);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Unavailable');
    editor.save();
    const put = request('1/relations');
    expect(put.request.body).toEqual({sourceProductId:1,revision:3,items:[
      {targetProductId:9,position:0,kind:'Complementary'},{targetProductId:8,position:1,kind:'Similar'}]});
    put.flush({}, {status:409,statusText:'Conflict'});
    editor.save();
    expect(editor.message()).toBe('Conflict');
    expect(editor.rows()).toHaveLength(2);
    editor.reload();
    request('1/relations').flush({sourceProductId:1,revision:4,items:[{target:item,kind:'Similar',position:0}]});
    editor.remove(item.id);
    editor.save();
    const clear = request('1/relations');
    expect(clear.request.body.items).toEqual([]);
    clear.flush({sourceProductId:1,revision:5,items:[]});
    expect(editor.dirty()).toBe(false);
  });
});
