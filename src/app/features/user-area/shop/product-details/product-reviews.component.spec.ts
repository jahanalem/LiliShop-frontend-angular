import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { AccountService } from 'src/app/core/services/account.service';
import { LanguageService } from 'src/app/core/services/language.service';
import { ProductReviewsComponent } from './product-reviews.component';
import { ReviewQueueComponent } from 'src/app/features/admin-area/admin/operations/review-queue.component';

describe('D3b reviews', () => {
  let http:HttpTestingController;
  const user = new BehaviorSubject<{id:number}|null>(null);
  const empty = {enabled:true,total:0,average:null,verified:0,distribution:[0,0,0,0,0],filtered:0,items:[]};
  const text = {revision:1,rating:1,body:'<script>test</script>',title:'نظر',language:'fa'};
  const row = {id:'row',text,verified:false,publishedAt:'2026-01-02T10:00:00Z'};

  beforeEach(() => {
    user.next({id:42});
    TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting(),provideRouter([]),
      {provide:AccountService,useValue:{currentUser$:user}},
      {provide:LanguageService,useValue:{currentCode:()=> 'fa'}},
      {provide:TranslationService,useValue:{translate:(key:string)=>key}}
    ]});
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());
  function mount() {
    const f = TestBed.createComponent(ProductReviewsComponent);
    f.componentRef.setInput('product',5);
    f.detectChanges();
    return f;
  }
  function page() { return http.expectOne(r=>r.url.endsWith('products/5/reviews') && r.method==='GET'); }
  function mine() { return http.expectOne(r=>r.url.endsWith('products/5/review-eligibility')); }

  it('renders only text, counts unverified ratings and keeps the overall summary when filtering', () => {
    user.next(null);
    const f = mount();
    const result = {...empty,total:1,average:1,filtered:1,distribution:[1,0,0,0,0],items:[row]};
    page().flush(result);
    f.detectChanges();
    expect(f.nativeElement.querySelectorAll('meter')).toHaveLength(5);
    expect(f.nativeElement.querySelector('article script')).toBeNull();
    expect(f.nativeElement.querySelector('article p[dir=auto]').textContent).toBe(text.body);
    expect(f.nativeElement.querySelector('.badge-text')).toBeNull();
    f.componentInstance.rating = 5;
    f.componentInstance.sort = 'high';
    f.componentInstance.refresh();
    const request = page();
    expect(request.request.params.get('rating')).toBe('5');
    expect(request.request.params.get('sort')).toBe('high');
    request.flush({...result,filtered:0,items:[]});
    f.detectChanges();
    expect(f.nativeElement.querySelector('article')).toBeNull();
    expect(f.nativeElement.textContent).toContain('1 published reviews');
  });

  it('drops stale author data on identity changes and never writes when ineligible', () => {
    const f = mount();
    const old = mine();
    const first = page();
    user.next({id:99});
    f.detectChanges();
    expect(first.cancelled && old.cancelled).toBe(true);
    page().flush(empty);
    mine().flush({enabled:true,canWrite:false,mine:null});
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Writing is unavailable');
    f.componentInstance.save();
    expect(f.nativeElement.querySelector('form')).toBeNull();
    user.next(null);
    f.detectChanges();
    page().flush({...empty,enabled:false});
    f.detectChanges();
    expect(f.nativeElement.querySelector('section')).toBeNull();
  });

  it('submits only once with the server version and handles stale editing safely', () => {
    const f = mount();
    page().flush(empty);
    mine().flush({enabled:true,canWrite:true,mine:{...row,version:4,decision:'Approved'}});
    const c = f.componentInstance;
    c.edit();
    f.detectChanges();
    expect(f.nativeElement.querySelectorAll('fieldset input[type=radio]')).toHaveLength(5);
    c.body = 'Unchanged direction';
    c.save();
    c.save();
    const save = http.expectOne(r=>r.url.endsWith('reviews/row') && r.method==='PUT');
    expect(save.request.body).toMatchObject({version:4,rating:1,language:'fa'});
    expect(save.request.body.authorId).toBeUndefined();
    save.flush({code:'review_conflict'},{status:409,statusText:'Conflict'});
    mine().flush({enabled:true,canWrite:true,mine:{...row,version:5,decision:'Approved'}});
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Review changed');
    user.next(null);
    f.detectChanges();
    page().flush(empty);
    expect(c.body).toBe('');
    expect(c.eligibility()).toBeNull();
  });

  it('keeps unresolved separate from denial and retries only the private request once', () => {
    const f = mount();
    page().flush(empty);
    mine().flush({enabled:true,canWrite:false,mine:null,unresolved:true});
    f.detectChanges();
    const label = () => f.nativeElement.textContent;
    expect(label()).toContain('couldn’t verify');
    expect(label()).not.toContain('Writing is unavailable');
    expect(label()).not.toContain('Write a review');
    f.nativeElement.querySelector('p[role=status] button').click();
    f.componentInstance.retryEligibility();
    const retry = mine();
    expect(f.componentInstance.checking()).toBe(true);
    retry.flush({enabled:true,canWrite:true,canAppeal:false,mine:null,unresolved:false});
    f.detectChanges();
    expect(label()).toContain('Write a review');
    f.componentInstance.refresh();
    page().flush(empty);
    f.componentInstance.edit();
    f.componentInstance.score = 3;
    f.componentInstance.save();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('products/5/reviews')).flush({});
    page().flush(empty);
    mine().flush({enabled:true,canWrite:false,mine:{...row,version:1,decision:'Pending'}});
    f.detectChanges();
    expect(label()).toContain('Awaiting moderation');
    expect(label()).not.toContain('Writing is unavailable');
  });

  it('keeps public results on eligibility failure and cancels retry on product change', () => {
    const f = mount();
    page().flush(empty);
    mine().flush({}, {status:503,statusText:'Unavailable'});
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('No reviews published yet');
    expect(f.nativeElement.textContent).toContain('couldn’t verify');
    f.componentInstance.retryEligibility();
    const retry = mine();
    f.componentRef.setInput('product',6);
    f.detectChanges();
    expect(retry.cancelled).toBe(true);
    http.expectOne(r => r.url.endsWith('products/6/reviews')).flush(empty);
    http.expectOne(r => r.url.endsWith('products/6/review-eligibility'))
      .flush({enabled:true,canWrite:false,mine:null});
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Writing is unavailable');
    expect(f.nativeElement.textContent).not.toContain('couldn’t verify');
  });

  it('does not trust an earlier grant after submission reports incomplete evidence', () => {
    const f = mount();
    page().flush(empty);
    mine().flush({enabled:true,canWrite:true,mine:null});
    const c = f.componentInstance;
    c.edit();
    c.score = 4;
    c.save();
    http.expectOne(r => r.method === 'POST').flush({code:'review_unresolved'},{status:503,statusText:'Unavailable'});
    mine().flush({enabled:true,canWrite:false,mine:null,unresolved:true});
    f.detectChanges();
    expect(c.error()).toBe('Unresolved');
    expect(f.nativeElement.querySelector('form')).toBeNull();
    c.save();
    expect(f.nativeElement.textContent).not.toContain('Writing is unavailable');
  });

  it('moderates the displayed public revision and refreshes on conflicts', () => {
    const f = TestBed.createComponent(ReviewQueueComponent);
    const queue = () => http.expectOne(r=>r.url.endsWith('operations/reviews'));
    const item = {...row,decision:'Pending',productId:5,version:8,text:{...text,revision:2},
      held:false,hidden:false,published:text,reported:{text,reason:'Privacy'},history:[]};
    queue().flush({enabled:true,total:1,items:[item]});
    f.detectChanges();
    f.componentInstance.decide(item,'Hide','Privacy');
    const req = http.expectOne(r=>r.url.endsWith('reviews/row/decisions'));
    expect(req.request.body).toMatchObject({action:'Hide',reason:'Privacy',version:8,revision:1});
    req.flush({},{status:409,statusText:'Conflict'});
    queue().flush({enabled:true,total:0,items:[]});
    f.detectChanges();
    expect(f.nativeElement.querySelector('article')).toBeNull();
    expect(f.nativeElement.textContent).toContain('Review changed');
  });
});
