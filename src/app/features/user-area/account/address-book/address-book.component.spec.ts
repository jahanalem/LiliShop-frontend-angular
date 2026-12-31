import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { AccountService } from 'src/app/core/services/account.service';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import type { IUser } from 'src/app/shared/models/user';
import type { SavedAddress } from 'src/app/shared/models/saved-address';
import { environment } from 'src/environments/environment';
import { AddressBookComponent } from './address-book.component';

const path = environment.apiUrl + 'account/addresses';
const account: IUser = {
  id: 1, email: 'fixture@example.test', displayName: 'Fixture', role: 'Standard', emailConfirmed: true, token: 'synthetic',
};
const home: SavedAddress = {
  id: 7, revision: 3, label: 'Home', isDefaultShipping: true, isDefaultBilling: false,
  address: { firstName: 'Test', lastName: 'Buyer', street: 'Example 12', city: 'City', state: 'State', zipCode: '01234', countryCode: 'DE' },
};

describe('Customer address book', () => {
  let fixture: ComponentFixture<AddressBookComponent>;
  let http: HttpTestingController;
  let principal: BehaviorSubject<IUser | null>;
  const find = (selector: string) => fixture.nativeElement.querySelector(selector) as HTMLElement | null;
  const click = (key: string) => {
    find(`[data-cy="${key}"]`)!.click();
    fixture.detectChanges();
  };
  const setFields = (row: SavedAddress) => {
    for (const [field, value] of Object.entries(row.address)) {
      const input = find(`[data-address="${field}"]`) as HTMLInputElement;
      input.value = value ?? '';
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
  };

  beforeEach(() => {
    TestBed.resetTestingModule();
    principal = new BehaviorSubject<IUser | null>(account);
    TestBed.configureTestingModule({
      imports: [AddressBookComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(),
        { provide: AccountService, useValue: { currentUser$: principal } },
        { provide: TranslationService, useValue: { translate: (key:string) => key } }],
    });
    fixture = TestBed.createComponent(AddressBookComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });
  afterEach(() => {
    try { http?.verify(); }
    finally { TestBed.resetTestingModule(); }
  });

  it('renders the empty state and keeps one create identity after a lost reply', () => {
    http.expectOne(path).flush([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('AddressBook.Empty');
    click('add-address');
    setFields(home);
    click('save-address');
    const first = http.expectOne({ method: 'POST', url: path });
    expect(first.request.body.address.street).toBe('Example 12');
    first.error(new ProgressEvent('network'));
    fixture.detectChanges();
    click('save-address');
    const retry = http.expectOne({ method: 'POST', url: path });
    expect(retry.request.body.requestId).toBe(first.request.body.requestId);
    retry.flush(home);
    http.expectOne(path).flush([home]);
    fixture.detectChanges();
    expect(find('[data-cy=default-shipping]')?.getAttribute('aria-pressed')).toBe('true');
    expect(find('[data-cy=default-billing]')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('changes only the chosen default and requires confirmation for a revision-bound delete', () => {
    http.expectOne(path).flush([home]);
    fixture.detectChanges();
    click('default-billing');
    const change = http.expectOne({ method: 'PUT', url: path + '/7/defaults' });
    expect(change.request.body).toEqual({ revision: 3, billing: true });
    const updated = { ...home, revision: 4, isDefaultBilling: true };
    change.flush(updated);
    http.expectOne(path).flush([updated]);
    fixture.detectChanges();
    click('delete-address');
    http.expectNone(request => request.method === 'DELETE');
    click('confirm-delete-address');
    http.expectOne({ method: 'DELETE', url: path + '/7?revision=4' }).flush(null);
    http.expectOne(path).flush([]);
    fixture.detectChanges();
    expect(find('[data-cy=saved-address]')).toBeNull();
  });

  it('rejects invalid countries locally and reports a stale edit without replay', () => {
    http.expectOne(path).flush([home]);
    fixture.detectChanges();
    click('edit-address');
    setFields({ ...home, address: { ...home.address, countryCode: 'ZZ' } });
    click('save-address');
    http.expectNone(request => request.method === 'PUT');
    expect(find('[role=alert]')?.textContent).toContain('AddressBook.InvalidCountry');
    setFields(home);
    click('save-address');
    const edit = http.expectOne({ method: 'PUT', url: path + '/7' });
    expect(edit.request.body.revision).toBe(3);
    edit.flush({ code: 'address_changed' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(find('[role=alert]')?.textContent).toContain('AddressBook.Conflict');
    expect(find('[data-cy=save-address]')).toBeNull();
  });

  it('cancels the old account load and clears the old private projection', () => {
    const old = http.expectOne(path);
    principal.next({ ...account, id: 2, email: 'other@example.test' });
    expect(old.cancelled).toBe(true);
    http.expectOne(path).flush([]);
    fixture.detectChanges();
    expect(find('[data-cy=saved-address]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('AddressBook.Empty');
    principal.next(null);
    fixture.detectChanges();
    expect(find('[data-cy=add-address]')).toBeNull();
  });
});
