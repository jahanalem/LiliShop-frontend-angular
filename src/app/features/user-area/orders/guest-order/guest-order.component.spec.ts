import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountService } from 'src/app/core/services/account.service';
import { LanguageService } from 'src/app/core/services/language.service';
import { LOCAL_STORAGE_KEYS } from 'src/app/shared/constants/auth';
import type { IUser } from 'src/app/shared/models/user';
import { GuestOrderComponent } from './guest-order.component';
import type { OrderAction, OrderGrant } from './guest-order-api';

const none:OrderGrant={scope:'None',canAct:true,canLink:true,canRead:true,canRecover:true};
const read:OrderGrant={...none,scope:'Read',expiresInSeconds:60,orderId:12,csrf:'test-grant'};
const challenge:OrderGrant={...none,scope:'Challenge',expiresInSeconds:20,csrf:'test-challenge'};
const person:IUser={id:1,email:'fixture@example.test',displayName:'Fixture',role:'Standard',emailConfirmed:true,token:'synthetic'};
const detail={order:{id:12},workflow:{lines:[]},cases:{cases:[]},returns:{cases:[]},refunds:[],corrections:[],
  invoice:{id:34,orderId:12},invoicePdfReady:true};
const purchase=()=>({ id:'fixture',attemptId:'fixed',shippingQuoteId:'offer',currency:'eur',totalMinor:1000,subtotal:8,
  shipping:2,total:10,expiresAt:new Date(Date.now()+90000).toISOString(),state:'Ready',financialHash:'A'.repeat(64),
  financial:{ treatment:'Taxable',productDiscountMinor:0,orderDiscountMinor:0,netMinor:840,taxMinor:160,grossMinor:1000,
    rates:[{rateBps:1900,netMinor:840,taxMinor:160,grossMinor:1000}] } });
const field=(value:string)=>{
  const input=document.createElement('input');
  input.value=value;
  return input;
};

describe('order-scoped guest access',()=>{
  let ui:GuestOrderComponent, http:HttpTestingController, account:BehaviorSubject<IUser|null>;
  let signalPeer:()=>void;
  function expectRequest(method:string,route:string,grant?:OrderGrant,link=false) {
    const test=http.expectOne({method,url:'/api/guest/orders/'+route});
    const {headers,redirect,withCredentials,cache}=test.request;
    expect(withCredentials).toBe(true);
    expect(cache).toBe('no-store');
    expect(redirect).toBe('error');
    expect(headers.get('X-Guest-Request')).toBe('1');
    expect(headers.get('X-Guest-Mode')).toBe(link?'link':'order');
    expect(headers.get('X-Guest-CSRF')).toBe(grant?.csrf ?? null);
    expect(headers.get('Authorization')).toBe(link?'Bearer '+person.token:null);
    return test;
  }
  function open(grant=read) {
    ui.begin();
    expectRequest('GET','session').flush(grant);
    expectRequest('GET','detail',grant).flush(detail);
  }
  function authorizeLink() {
    account.next(person);
    open();
    ui.beginLink();
    expectRequest('GET','session',undefined,true).flush(read);
    const password=field('temporary');
    ui.reauthenticate(password,field(''),false);
    http.expectNone('/api/guest/orders/link/challenge');
    const mfa=field('123456');
    ui.reauthenticate(password,mfa,true);
    const issue=expectRequest('POST','link/challenge',read,true);
    expect(issue.request.body).toEqual({commandId:expect.any(String),password:'temporary',twoFactorCode:'123456',consent:true});
    expect(password.value+mfa.value).toBe('');
    issue.flush({...read,csrf:'bound'});
    return issue.request.body.commandId;
  }
  beforeEach(()=>{
    vi.stubGlobal('location',new URL('https://localhost:49998/guest-order'));
    vi.stubGlobal('BroadcastChannel',class {
      set onmessage(value:()=>void) { signalPeer=value; }
      close() {}
      postMessage() {}
    });
    localStorage.clear();
    sessionStorage.clear();
    account=new BehaviorSubject<IUser|null>(null);
    TestBed.configureTestingModule({
      imports:[GuestOrderComponent],
      providers:[
        provideHttpClient(withInterceptors([()=>{throw new Error('Registered interceptor entered');}])),
        provideHttpClientTesting(),
        {provide:AccountService,useValue:{currentUser$:account}},
        {provide:LanguageService,useValue:{currentCode:()=> 'en'}}
      ]
    }).overrideComponent(GuestOrderComponent,{set:{template:'',imports:[]}});
    const fixture=TestBed.createComponent(GuestOrderComponent);
    ui=fixture.componentInstance;
    http=TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });
  afterEach(()=>{
    http.verify();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('keeps reference, email and codes out of persistent storage and uses a rotated read grant',()=>{
    ui.begin();
    expectRequest('GET','session').flush(none);
    const reference=field('private'),email=field(person.email);
    ui.send(reference,email);
    expect(reference.value+email.value).toBe('');
    const sent=expectRequest('POST','challenge');
    expect(sent.request.body).toEqual({reference:'private',email:person.email});
    sent.flush(challenge);
    const code=field('12345678');
    ui.verify(code);
    expect(code.value).toBe('');
    expectRequest('POST','verify',challenge).flush(read);
    expectRequest('GET','detail',read).flush(detail);
    expect(ui.detail()?.order.id).toBe(12);
    expect(localStorage.length+sessionStorage.length).toBe(0);
  });

  it('requires the current challenge on resend and accepts only neutral errors',()=>{
    ui.begin();
    expectRequest('GET','session').flush(challenge);
    ui.send(field('private'),field(person.email));
    expectRequest('POST','challenge',challenge).flush({...challenge,csrf:'second'});
    ui.verify(field('12345678'));
    expectRequest('POST','verify',{...challenge,csrf:'second'}).flush({code:'guest_code_invalid',detail:'unsafe'},
      {status:422,statusText:'Invalid'});
    expect(ui.problem()).toBe(ui.labels.Invalid);
    expect(ui.detail()).toBeNull();
  });

  it.each([401,403,404,429,503])('handles a protected order failure %i without account replay',status=>{
    ui.begin();
    expectRequest('GET','session').flush(read);
    expectRequest('GET','detail',read).flush({detail:'raw private text'},{status,statusText:'Failed'});
    expect(ui.problem()).not.toContain('raw');
    expect(ui.detail()).toBeNull();
    expect(ui.busy()).toBe(false);
  });

  it.each([{order:{id:99}},{invoice:{id:34,orderId:99}},{returns:{cases:[{orderId:99}]}}])(
    'rejects a mismatched order, document or return %#',override=>{
      ui.begin();
      expectRequest('GET','session').flush(read);
      expectRequest('GET','detail',read).flush({...detail,...override});
      expect(ui.detail()).toBeNull();
      expect(ui.grant()).toBeNull();
    });

  it('does not request unassociated documents and cancels outstanding downloads on revocation',()=>{
    open();
    ui.download({invoice:90});
    ui.download({correction:'../private'});
    ui.download({invoice:34});
    const request=expectRequest('GET','invoice/34/pdf',read);
    expect(request.request.responseType).toBe('blob');
    signalPeer();
    expect(request.cancelled).toBe(true);
    expect(ui.detail()).toBeNull();
  });

  it('revokes an authorized document object URL immediately on identity change',()=>{
    const original=globalThis.URL;
    const revoke=vi.fn();
    vi.stubGlobal('URL',class extends original {
      static override createObjectURL(){return 'blob:temporary';}
      static override revokeObjectURL(url:string){revoke(url);}
    });
    const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
    try {
      open();
      ui.download({invoice:34});
      expectRequest('GET','invoice/34/pdf',read).flush(new Blob(['%PDF-'],{type:'application/pdf'}));
      expect(click).toHaveBeenCalledOnce();
      account.next(person);
      expect(revoke).toHaveBeenCalledWith('blob:temporary');
    } finally {click.mockRestore();}
  });

  it('drops all old sessions before stale responses can render after account changes',()=>{
    ui.begin();
    expectRequest('GET','session').flush(read);
    const pending=expectRequest('GET','detail',read);
    account.next(person);
    expect(pending.cancelled).toBe(true);
    expect(ui.grant()).toBeNull();
    open();
    ui.storage(new StorageEvent('storage',{key:LOCAL_STORAGE_KEYS.AUTH_TOKEN}));
    expect(ui.detail()).toBeNull();
    expect(ui.mayLink()).toBe(false);
  });

  it('expires the view even without another action and clears the browser history snapshot',()=>{
    vi.useFakeTimers();
    open({...read,expiresInSeconds:1});
    vi.advanceTimersByTime(1000);
    expect(ui.detail()).toBeNull();
    expect(ui.problem()).toBe(ui.labels.Expired);
    open();
    ui.leave();
    expect(ui.grant()).toBeNull();
    expect(ui.detail()).toBeNull();
  });

  it('authorizes only the exact reviewed action and refreshes the order on success',()=>{
    open();
    const action:OrderAction={purpose:'Cancel',orderId:12,cancellation:{
      commandId:crypto.randomUUID(),expectedOrderRevision:2,items:[{orderItemId:4,quantity:1}],reason:'Synthetic'}};
    ui.prepare({...action,orderId:13});
    ui.prepare(action);
    ui.prepare(action);
    const challenge=expectRequest('POST','elevation',read);
    expect(challenge.request.body).toEqual(action);
    challenge.flush({...read,csrf:'action'});
    expect(ui.detail()).toBeNull();
    ui.verify(field('12345678'));
    ui.verify(field('12345678'));
    const request=expectRequest('POST','actions',{...read,csrf:'action'});
    expect(request.request.body).toEqual({request:action,code:'12345678'});
    request.flush({caseId:'fixture'});
    expectRequest('GET','session').flush(read);
    expectRequest('GET','detail',read).flush(detail);
    expect(ui.action()).toBeNull();
  });

  it('never retries a declaration or stores its details when delivery is uncertain',()=>{
    open();
    const action:OrderAction={purpose:'Return',orderId:12,expectedOrderRevision:4,declaration:{
      commandId:crypto.randomUUID(),kind:'Defect',statement:'Synthetic',full:true,confirmed:true,
      items:[{shipmentId:'parcel',orderItemId:2,quantity:1}],culture:'en',name:'',email:person.email,
      contract:'',policyRevision:'v1'}};
    ui.prepare(action);
    expectRequest('POST','elevation',read).flush(read);
    ui.verify(field('12345678'));
    expectRequest('POST','actions',read).error(new ProgressEvent('network'));
    ui.verify(field('12345678'));
    expect(ui.problem()).toBe(ui.labels.Uncertain);
    expect(localStorage.length+sessionStorage.length).toBe(0);
    expect(ui.detail()).toBeNull();
  });

  it('ties reported evidence to the parent case and denies stale grants',()=>{
    open();
    const action:OrderAction={purpose:'Evidence',orderId:12,caseId:'candidate',
      evidence:{commandId:crypto.randomUUID(),kind:'Sending',expectedRevision:6,status:'Reported'}};
    ui.prepare(action);
    const request=expectRequest('POST','elevation',read);
    expect(request.request.body).toEqual(action);
    request.flush({...read,orderId:99});
    ui.verify(field('12345678'));
    expect(ui.grant()).toBeNull();
  });

  it('uses a deliberate link mode and revokes guest views after one successful command',()=>{
    const commandId=authorizeLink();
    ui.verify(field('12345678'));
    const link=expectRequest('POST','link',{...read,csrf:'bound'},true);
    expect(link.request.body).toEqual({code:'12345678',commandId,consent:true});
    link.flush({linked:true});
    expect(ui.linked()).toBe(true);
    expect(ui.grant()).toBeNull();
    expect(ui.accountLabel()).toBe('');
  });

  it('discards the elevated command when a user signs out',()=>{
    authorizeLink();
    account.next(null);
    ui.verify(field('12345678'));
    expect(ui.linking()).toBeNull();
    expect(ui.accountLabel()).toBe('');
  });

  it('never links a guest purchase automatically or with an unverified account',()=>{
    account.next({...person,emailConfirmed:false});
    open();
    ui.beginLink();
    expect(ui.linking()).toBeNull();
    ui.end();
    expectRequest('DELETE','session',read).flush(null,{status:204,statusText:'No Content'});
    expect(ui.detail()).toBeNull();
  });

  it('recovers only the original payment and never confirms without explicit consent',()=>{
    const grant:OrderGrant={...read,scope:'Recovery',orderId:undefined};
    ui.begin();
    expectRequest('GET','session').flush(grant);
    expectRequest('GET','recovery',grant).flush(purchase());
    ui.recoverAction();
    http.expectNone('/api/guest/orders/recovery/confirmation');
    ui.consent.set(true);
    ui.recoverAction();
    const request=expectRequest('POST','recovery/confirmation',grant);
    expect(request.request.body).toMatchObject({attemptId:'fixed',totalMinor:1000,shippingQuoteId:'offer'});
    request.flush({...purchase(),attemptId:'another'});
    expect(ui.checkout()).toBeNull();
    expect(ui.problem()).toBe(ui.labels.Invalid);
  });
});
