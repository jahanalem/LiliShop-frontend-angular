import { TextInputComponent } from 'src/app/shared/components/text-input/text-input.component';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ChangeDetectionStrategy, Component, inject, input, OnDestroy } from '@angular/core';
import { Subject, catchError, of, takeUntil, tap } from 'rxjs';
import { normalizeDeliveryCountryCode } from 'src/app/shared/models/delivery-country';
import { AccountService } from 'src/app/core/services/account.service';
import { NotificationService } from 'src/app/core/services/notification.service';
import { RouterModule } from '@angular/router';
import { CdkStepperModule } from '@angular/cdk/stepper';

import { type CheckoutForm } from '../checkout.component';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { TranslationService } from 'src/app/core/i18n/translation.service';

@Component({
  selector: 'app-checkout-address',
  templateUrl: './checkout-address.component.html',
  styleUrls: ['./checkout-address.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [TranslatePipe, RouterModule, TextInputComponent, MatButtonModule, MatIconModule, CdkStepperModule]
})
export class CheckoutAddressComponent implements OnDestroy {
  protected readonly TranslationKeys = TranslationKeys;

  // The whole checkout form node, passed down from the parent.
  checkoutForm = input.required<CheckoutForm>();
  readonly billingValid = input(true);
  readonly addressBookAvailable = input(false);

  destroy$ = new Subject<void>();

  private accountService = inject(AccountService);
  private translationService = inject(TranslationService);
  private notificationService = inject(NotificationService);

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  saveUserAddress(): void {
    const fields = this.checkoutForm().address;
    const { countryCode, ...address } = fields().value();
    const update = fields.countryCode().dirty()
      ? { ...address, countryCode: normalizeDeliveryCountryCode(countryCode) }
      : address;

    this.accountService
      .updateAddress(update)
      .pipe(
        takeUntil(this.destroy$),
        tap(() => this.notificationService.showSuccess(this.translationService.translate(TranslationKeys.Checkout.AddressSaved))),
        catchError((error: any) => {
          this.notificationService.showError(error.message);
          console.error(error);
          return of();
        }),
      )
      .subscribe();
  }

  isSaveDisabled(): boolean {
    const address = this.checkoutForm().address();
    return !address.valid() || !address.dirty();
  }
}
