import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { environment } from 'src/environments/environment';
import { jwtInterceptor } from '../interceptors/jwt.interceptor';
import { AccountService } from './account.service';
import { LanguageService } from './language.service';

describe('D5b registered checkout session lifetime', () => {
  const api = environment.apiUrl;
  const token = (id: number, version = 1) => 'synthetic.' + btoa(JSON.stringify({
    nameid: String(id), role: 'Standard', SecurityStamp: 'fixture', version
  })) + '.test';
  const user = (id: number) => ({
    id, email: 'fixture-' + id + '@example.test', displayName: 'Fixture', role: 'Standard',
    token: token(id), emailConfirmed: true
  });
  const navigateByUrl = vi.fn();
  const legacy = 'lilishop.checkout.v1:1';
  const seed = () => localStorage.setItem(legacy, JSON.stringify({
    requestKey: 'efe56efe-b1e9-471c-8e15-2251ecdab733',
    checkoutId: null, fingerprint: JSON.stringify({ shipToAddress: { street: 'test-only marker' } })
  }));
  const denied = { status: 401, statusText: 'Unauthorized' };
  let requests: HttpTestingController;
  let account: AccountService;
  let active: number | null;

  beforeEach(() => {
    localStorage.clear();
    navigateByUrl.mockClear();
    localStorage.setItem('test-preference', 'de');
    seed();
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(withInterceptors([jwtInterceptor])), provideHttpClientTesting(),
      { provide: LanguageService, useValue: { applyProfileLanguage: vi.fn() } },
      { provide: Router, useValue: { navigateByUrl } }
    ] });
    requests = TestBed.inject(HttpTestingController);
    account = TestBed.inject(AccountService);
    account.currentUser$.subscribe(value => active = value?.id ?? null);
    account.updateCurrentUserState(user(1));
  });
  afterEach(() => {
    requests.verify();
    expect(localStorage.getItem('test-preference')).toBe('de');
    localStorage.clear();
  });

  it('scrubs old records and clears locally while logout is still pending, even if it later fails', () => {
    expect(localStorage.getItem(legacy)).toBeNull();
    seed();
    account.logout();
    const request = requests.expectOne(api + 'account/logout');
    expect(request.request.headers.has('Authorization')).toBe(true);
    expect(active).toBeNull();
    expect(account.isSessionCurrent()).toBe(false);
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem(legacy)).toBeNull();
    expect(localStorage.getItem('lilishop.checkout.v2:1')?.includes('test-only marker')).toBe(false);
    account.updateCurrentUserState(user(2));
    request.error(new ProgressEvent('error'));
    expect(active).toBe(2);
    expect(account.isSessionCurrent()).toBe(true);
    expect(navigateByUrl).toHaveBeenCalledOnce();
  });

  it('drops stale user, login and registration responses across logout and same-account return', () => {
    const late = vi.fn();
    account.getCurrentUser().subscribe(late);
    account.login({}).subscribe(late);
    account.register({}).subscribe(late);
    account.LoginWithGoogle('synthetic').subscribe(late);
    account.logout();
    requests.expectOne(api + 'account/logout').flush({});
    account.updateCurrentUserState(user(1));
    for (const endpoint of ['currentuser', 'login', 'register', 'google-login']) {
      requests.expectOne(api + 'account/' + endpoint).flush(user(2));
    }
    expect(late).not.toHaveBeenCalled();
    expect(active).toBe(1);
    expect(account.isSessionCurrent()).toBe(true);
  });

  it.each(['storage', 'pageshow', 'focus'])('invalidates a suspended view on %s without adopting or deleting the next identity', event => {
    const oldValue = localStorage.getItem('token');
    const newValue = JSON.stringify(token(2));
    seed();
    localStorage.setItem('token', newValue);
    expect(account.isSessionCurrent()).toBe(false);
    window.dispatchEvent(event === 'storage'
      ? new StorageEvent(event, { key: 'token', oldValue, newValue })
      : new Event(event));
    expect(active).toBeNull();
    expect(localStorage.getItem(legacy)).toBeNull();
    expect(localStorage.getItem('token') === newValue).toBe(true);
    requests.expectNone(api + 'account/logout');
  });

  it('minimizes a later v1 write from another tab without disturbing the live account', () => {
    localStorage.removeItem('lilishop.checkout.v2:1');
    seed();
    window.dispatchEvent(new StorageEvent('storage', { key: legacy, newValue: 'stale event payload' }));
    expect(localStorage.getItem(legacy)).toBeNull();
    const retained = localStorage.getItem('lilishop.checkout.v2:1');
    expect(!!retained && !retained.includes('test-only marker')).toBe(true);
    expect(active).toBe(1);
    expect(account.isSessionCurrent()).toBe(true);
    requests.expectNone(api + 'account/logout');
  });

  it('clears private subscribers on token loss with no storage event', () => {
    localStorage.removeItem('token');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(active).toBeNull();
    expect(account.isSessionCurrent()).toBe(false);
  });

  it.each([true, false])('clears local state when global logout ends with success=%s', success => {
    account.logoutFromAllDevices().subscribe({ error: () => {} });
    const request = requests.expectOne(api + 'account/logout-from-all-devices');
    expect(request.request.headers.has('Authorization')).toBe(true);
    expect(active).toBeNull();
    expect(localStorage.getItem('token')).toBeNull();
    if (success) request.flush({});
    else request.error(new ProgressEvent('error'));
    expect(active).toBeNull();
    expect(localStorage.getItem('token')).toBeNull();
  });

  it('prevents a pending address read or save leaking across a storage race', () => {
    const restored = vi.fn();
    account.getUserAddress().subscribe(restored);
    const pending = requests.expectOne(api + 'account/address');
    localStorage.setItem('token', JSON.stringify(token(2)));
    pending.flush({ street: 'Synthetic marker' });
    expect(restored).not.toHaveBeenCalled();
    account.updateAddress({ firstName: 'Test', lastName: 'Fixture', street: 'Marker',
      city: 'Test', state: 'Test', zipCode: '00000', countryCode: 'DE' }).subscribe();
    requests.expectNone(api + 'account/address');
  });

  it('never applies a late global logout callback to the next login', () => {
    const next = vi.fn();
    account.logoutFromAllDevices().subscribe(next);
    account.updateCurrentUserState(user(2));
    requests.expectOne(api + 'account/logout-from-all-devices').flush({});
    expect(next).not.toHaveBeenCalled();
    expect(active).toBe(2);
  });

  it.each(['refresh', 'retry'])('clears a rejected private session after %s fails without repeated refresh', phase => {
    const fail = vi.fn();
    const path = api + 'checkout/shipping-mode';
    TestBed.inject(HttpClient).get(path).subscribe({ error: fail });
    requests.expectOne(path).flush({}, denied);
    const refresh = requests.expectOne(api + 'account/refresh-token');
    if (phase === 'refresh') refresh.flush({}, denied);
    else {
      refresh.flush({ accessToken: token(1, 2) });
      requests.expectOne(path).flush({}, denied);
    }
    expect(fail).toHaveBeenCalledOnce();
    expect(active).toBeNull();
    expect(localStorage.getItem('token')).toBeNull();
    requests.expectOne(api + 'account/logout').flush({});
  });
});
