import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import type { IAddress } from 'src/app/shared/models/address';
import { emptyAddress, validAddress } from 'src/app/shared/models/purchase-address';

@Component({
  selector: 'app-purchase-address', imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset [disabled]="locked()">
      <legend>{{ (reusable() ? addressText.Details : billing() ? text.Guest.Billing : text.ShippingAddress) | translate }}</legend>
      @if (billing()) {
        <label><input type="checkbox" [checked]="!address()" (change)="address.set(address() ? null : empty())">
          {{ text.Guest.Same | translate }}</label>
      }
      @if (address(); as value) {
        <div class="grid">
          @for (f of fields; track f.key) {
            <label>{{ f.text | translate }}
              <input type="text" [required]="!reusable() || f.key !== 'countryCode'" [attr.autocomplete]="(reusable() ? '' : billing() ? 'billing ' : 'shipping ') + f.autocomplete"
                [attr.data-address]="f.key" [maxLength]="f.key === 'countryCode' ? 2 : 120"
                [value]="value[f.key] ?? ''" (input)="change(f.key, $event)" dir="auto">
            </label>
          }
        </div>
        @if (!reusable() && !valid(value)) { <small>{{ text.Guest.AddressInvalid | translate }}</small> }
      }
    </fieldset>
  `,
  styles: `
    fieldset { margin-block: 1rem; border: 1px solid var(--ls-border); border-radius: var(--ls-radius-md); min-inline-size: 0; padding: 1rem; }
    legend { font-weight: 600; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: .75rem; margin-block: .75rem; }
    input[type=text] { display:block; inline-size:100%; min-block-size:2.75rem; background:var(--ls-surface); color:inherit;
      border:1px solid var(--ls-border-strong); border-radius:var(--ls-radius-sm); padding-inline:.65rem; }
    input:focus-visible { outline: 2px solid var(--ls-focus-ring); outline-offset: 2px; }
  `
})
export class PurchaseAddressComponent {
  readonly address = model.required<IAddress | null>();
  readonly billing = input(false);
  readonly locked = input(false);
  readonly reusable = input(false);
  readonly addressText = TranslationKeys.AddressBook;
  readonly valid = validAddress;
  readonly empty = emptyAddress;
  readonly text = TranslationKeys.Checkout;
  get fields(): { key: keyof IAddress; text: string; autocomplete: string }[] {
    return [
      { key: 'firstName', text: this.text.FirstName, autocomplete: 'given-name' },
      { key: 'lastName', text: this.text.LastName, autocomplete: 'family-name' },
      { key: 'street', text: this.text.Street, autocomplete: 'address-line1' },
      { key: 'city', text: this.text.City, autocomplete: 'address-level2' },
      { key: 'state', text: this.text.State, autocomplete: 'address-level1' },
      { key: 'zipCode', text: this.text.ZipCode, autocomplete: 'postal-code' },
      { key: 'countryCode', text: this.reusable() ? this.addressText.Country : this.billing() ? this.text.Guest.BillingCountry : this.text.DeliveryCountryCode, autocomplete: 'country' }
    ];
  }
  change(key: keyof IAddress, event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.address.update(previous => previous && ({ ...previous, [key]: value }));
  }
}

@Component({
  selector: 'app-address-review', imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dl>
      <dt>{{ text.ShippingAddress | translate }}</dt><dd><bdi>{{ display(delivery()) }}</bdi></dd>
      <dt>{{ text.Guest.Billing | translate }}</dt><dd><bdi>{{ display(billing() ?? delivery()) }}</bdi></dd>
    </dl>
  `,
  styles: 'dt { font-weight: 600; } dd { margin: 0 0 .75rem; overflow-wrap: anywhere; }'
})
export class AddressReviewComponent {
  readonly delivery = input.required<IAddress>();
  readonly billing = input<IAddress | null>();
  readonly text = TranslationKeys.Checkout;
  display(a: IAddress) {
    return [a.firstName + ' ' + a.lastName, a.street, a.zipCode + ' ' + a.city, a.state, a.countryCode].filter(Boolean).join(', ');
  }
}
