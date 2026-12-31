import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { type Observable, type Subscription } from 'rxjs';
import { AccountService } from 'src/app/core/services/account.service';
import { AddressBookService } from 'src/app/core/services/address-book.service';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { LOCAL_STORAGE_KEYS } from 'src/app/shared/constants/auth';
import { isValidDeliveryCountryCode } from 'src/app/shared/models/delivery-country';
import { destination, emptyAddress } from 'src/app/shared/models/purchase-address';
import type { IAddress } from 'src/app/shared/models/address';
import type { SavedAddress } from 'src/app/shared/models/saved-address';
import { PurchaseAddressComponent } from '../../checkout/purchase-address.component';

@Component({
  selector: 'app-address-book',
  imports: [MatButtonModule, TranslatePipe, PurchaseAddressComponent],
  templateUrl: './address-book.component.html',
  styleUrl: './address-book.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddressBookComponent {
  private readonly api = inject(AddressBookService);
  private readonly destroy = inject(DestroyRef);
  private readonly editTitle = viewChild<ElementRef<HTMLElement>>('editTitle');
  private readonly add = viewChild<ElementRef<HTMLButtonElement>>('add');
  private operation?: Subscription;
  private principal: string | null = null;
  private generation = 0;
  private requestId = '';
  protected readonly text = TranslationKeys.AddressBook;
  protected readonly rows = signal<SavedAddress[] | null>(null);
  protected readonly busy = signal(false);
  protected readonly issue = signal('');
  protected readonly announcement = signal('');
  protected readonly editing = signal<SavedAddress | 'new' | null>(null);
  protected readonly deleting = signal<SavedAddress | null>(null);
  protected readonly draft = signal<IAddress | null>(null);
  protected readonly label = signal('');

  constructor() {
    inject(AccountService).currentUser$.pipe(takeUntilDestroyed()).subscribe(user => {
      const current = user?.token ? JSON.stringify([user.id, user.email]) : null;
      if (current === this.principal) return;
      this.reset(current);
      if (current) this.load();
    });
  }

  @HostListener('window:storage', ['$event'])
  protected accountChanged(event: StorageEvent) {
    if (event.key === LOCAL_STORAGE_KEYS.AUTH_TOKEN || event.key === null) this.reset(null);
  }

  private reset(principal: string | null) {
    this.generation++;
    this.operation?.unsubscribe();
    this.principal = principal;
    this.rows.set(null);
    this.editing.set(null);
    this.deleting.set(null);
    this.draft.set(null);
    this.label.set('');
    this.issue.set('');
    this.announcement.set('');
    this.busy.set(false);
    this.requestId = '';
  }

  protected load() {
    this.run(this.api.list(), rows => this.rows.set(rows));
  }

  protected edit(row: SavedAddress | 'new') {
    this.editing.set(row);
    this.deleting.set(null);
    this.issue.set('');
    this.draft.set(row === 'new' ? emptyAddress() : { ...row.address });
    this.label.set(row === 'new' ? '' : row.label ?? '');
    this.requestId = row === 'new' ? crypto.randomUUID() : '';
    requestAnimationFrame(() => this.editTitle()?.nativeElement?.focus());
  }

  protected closeEditor() {
    this.editing.set(null);
    this.deleting.set(null);
    this.draft.set(null);
    this.label.set('');
    this.requestId = '';
    requestAnimationFrame(() => this.add()?.nativeElement?.focus());
  }

  protected save() {
    const row = this.editing();
    const draft = this.draft();
    if (!row || !draft) return;
    if (!isValidDeliveryCountryCode(draft.countryCode ?? '')) {
      this.issue.set(this.text.InvalidCountry);
      return;
    }
    const address = destination(draft);
    if (!address.firstName || !address.lastName || !address.street || !address.city || !address.state || !address.zipCode) {
      this.issue.set(this.text.Invalid);
      return;
    }
    const label = this.label().trim() || null;
    const request = row === 'new' ? this.api.create(this.requestId, address, label) : this.api.update(row, address, label);
    this.change(request, () => this.closeEditor());
  }

  protected chooseDefault(row: SavedAddress, purpose: 'shipping' | 'billing') {
    const selected = purpose === 'shipping' ? row.isDefaultShipping : row.isDefaultBilling;
    this.change(this.api.defaults(row, { [purpose]: !selected }));
  }

  protected remove() {
    const row = this.deleting();
    if (row) this.change(this.api.remove(row), () => this.closeEditor());
  }

  private change<T>(request: Observable<T>, done?: () => void) {
    this.run(request, () => {
      this.announcement.set(this.text.Saved);
      done?.();
      this.load();
    });
  }

  private run<T>(request: Observable<T>, success: (value: T) => void) {
    if (this.busy() || !this.principal) return;
    const generation = this.generation;
    this.issue.set('');
    this.busy.set(true);
    this.operation = request.pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: value => {
        if (generation !== this.generation) return;
        this.busy.set(false);
        success(value);
      },
      error: error => {
        if (generation !== this.generation) return;
        this.busy.set(false);
        const code = error?.error?.code;
        this.issue.set(error?.status === 409 || error?.status === 404 ? this.text.Conflict :
          code === 'address_limit' ? this.text.Limit : code === 'invalid_address_country' ? this.text.InvalidCountry :
            error?.status === 422 || error?.status === 400 ? this.text.Invalid : this.text.Unavailable);
        if (error?.status === 409 || error?.status === 404) this.closeEditor();
      },
    });
  }
}
