import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { environment } from 'src/environments/environment';
import { AccountService } from '../services/account.service';
import { LanguageService } from '../services/language.service';
import { identityChanged } from '../services/workflow.service';
import { jwtInterceptor } from './jwt.interceptor';

describe('C7 concurrent session recovery',()=>{
  let http:HttpClient;
  let requests:HttpTestingController;
  let account:AccountService;
  const path = environment.apiUrl+'operations/refunds/12/decisions';
  const refresh = environment.apiUrl+'account/refresh-token';
  const session = (exp:number,nameid='3',role='SuperAdmin') =>
    'synthetic.'+btoa(JSON.stringify({nameid,role,SecurityStamp:'test-only',exp}))+'.synthetic';
  const denied = {status:401,statusText:'Unauthorized'};
  const actor = {id:3,displayName:'Test',email:'test@example.invalid',role:'SuperAdmin',
    emailConfirmed:true,token:session(1)};

  beforeEach(()=>{
    TestBed.configureTestingModule({providers:[
      provideHttpClient(withInterceptors([jwtInterceptor])),provideHttpClientTesting(),provideRouter([]),
      {provide:LanguageService,useValue:{applyProfileLanguage:vi.fn()}}
    ]});
    http=TestBed.inject(HttpClient);
    requests=TestBed.inject(HttpTestingController);
    account=TestBed.inject(AccountService);
    account.updateCurrentUserState(actor);
  });
  afterEach(()=>{localStorage.clear(); requests.verify();});

  it('shares one rotation, replays each exact request once and completes the waiting request',()=>{
    const done = vi.fn();
    const bodies = [{commandId:'one',expectedRevision:5},{commandId:'two',expectedRevision:8}];
    for (const body of bodies) http.post(path,body).subscribe({complete:done});
    for (const pending of requests.match(path)) pending.flush({},denied);
    requests.expectNone(path);
    requests.expectOne(refresh).flush({accessToken:session(2)});
    const replay = requests.match(path);
    expect(replay.map(x=>x.request.body)).toEqual(bodies);
    for (const r of replay) {
      expect(r.request.headers.get('Authorization')).toBe('Bearer '+session(2));
      r.flush({});
    }
    expect(done).toHaveBeenCalledTimes(2);
    http.get(path).subscribe();
    requests.expectOne(path).flush({},denied);
    requests.expectOne(refresh).flush({accessToken:session(3)});
    requests.expectOne(path).flush({});
  });

  it.each([409,503])('preserves session after a retried business request returns %s',status=>{
    const fail = vi.fn();
    http.post(path,{commandId:'unchanged'}).subscribe({error:fail});
    requests.expectOne(path).flush({},denied);
    requests.expectOne(refresh).flush({accessToken:session(2)});
    requests.expectOne(path).flush({}, {status,statusText:'Decision failed'});
    expect(fail.mock.calls[0][0].status).toBe(status);
    expect(localStorage.getItem('token')).toBe(JSON.stringify(session(2)));
    requests.expectNone(environment.apiUrl+'account/logout');
  });

  it('rejects a late refresh after the shared account changed',()=>{
    const fail=vi.fn();
    http.post(path,{}).subscribe({error:fail});
    requests.expectOne(path).flush({},denied);
    const pending=requests.expectOne(refresh);
    localStorage.setItem('token',JSON.stringify(session(2,'9')));
    pending.flush({accessToken:session(2)});
    requests.expectNone(path);
    expect(fail).toHaveBeenCalledOnce();
    expect(localStorage.getItem('token')).toBe(JSON.stringify(session(2,'9')));
  });

  it('clears private subscribers on cross-tab role change and rejects late current-user responses',()=>{
    const changed=vi.fn();
    const subscription=identityChanged(account).subscribe(changed);
    function rotate(token:string) {
      const oldValue=localStorage.getItem('token');
      const newValue=JSON.stringify(token);
      localStorage.setItem('token',newValue);
      const event = new StorageEvent('storage',{key:'token',oldValue,newValue});
      Object.defineProperty(event,'storageArea',{value:localStorage});
      window.dispatchEvent(event);
    }
    rotate(session(2));
    expect(changed).not.toHaveBeenCalled();
    account.loadCurrentUser(session(2)).subscribe();
    rotate(session(3,'3','Member'));
    expect(changed).toHaveBeenCalledOnce();
    requests.expectOne(environment.apiUrl+'account/currentuser').flush(actor);
    expect(localStorage.getItem('token')).toBe(JSON.stringify(session(3,'3','Member')));
    expect(changed).toHaveBeenCalledOnce();
    subscription.unsubscribe();
  });
});
