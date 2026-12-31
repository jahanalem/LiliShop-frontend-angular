import { CheckoutShipping } from '../checkout-shipping';
import { AddressReviewComponent } from '../purchase-address.component';
import { ShopCurrencyService } from 'src/app/core/services/shop-currency.service';
import { BasketSummaryComponent } from 'src/app/shared/components/basket-summary/basket-summary.component';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { IDialogData } from './../../../../shared/models/dialog-data.interface';
import { CdkStepper, CdkStepperModule } from '@angular/cdk/stepper';
import { ChangeDetectionStrategy, Component, computed, inject, input, OnDestroy, OnInit, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Subject, take, takeUntil } from 'rxjs';
import { AccountService } from 'src/app/core/services/account.service';
import { BasketService } from 'src/app/core/services/basket.service';
import { DialogComponent } from 'src/app/shared/components/dialog/dialog.component';

import { IBasket } from 'src/app/shared/models/basket';
import { IUser } from 'src/app/shared/models/user';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { TranslationService } from 'src/app/core/i18n/translation.service';

@Component({
    selector: 'app-checkout-review',
    templateUrl: './checkout-review.component.html',
    styleUrls: ['./checkout-review.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: true,
    imports: [TranslatePipe, BasketSummaryComponent, MatButtonModule, MatIconModule, CdkStepperModule, AddressReviewComponent]
})
export class CheckoutReviewComponent implements OnInit, OnDestroy {
  readonly shopCurrency = inject(ShopCurrencyService);
  protected readonly TranslationKeys = TranslationKeys;

  appStepper = input.required<CdkStepper>();
  basket     = signal<IBasket | null>(null);
  readonly shipping = inject(CheckoutShipping);
  readonly reviewItems = computed(() => {
    const items = this.basket()?.items ?? [];
    const input = this.shipping.input();
    if (!input) return [];
    const quote = input.shippingQuote;
    if (!quote) return items; // A restored legacy checkout has no quote lines.
    return items.flatMap(item => {
      const line = quote.lines.find(l => l.productId === item.id &&
        (item.productVariantId == null || item.productVariantId === l.variantId));
      return line ? [{ ...item, price: line.unitPriceMinor / 100 }] : [];
    });
  });

  private destroy$ = new Subject<void>();

  private basketService      = inject(BasketService);
  private accountService     = inject(AccountService);
  private dialog             = inject(MatDialog);
  private translationService = inject(TranslationService);

  constructor() { }

  ngOnInit(): void {
    this.basketService.basket$.pipe(takeUntil(this.destroy$)).subscribe(basket => {
      this.basket.set(basket);
    });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  createPaymentIntent() {
    this.accountService.getCurrentUser().subscribe(() => {
      this.accountService.currentUser$.pipe(take(1)).subscribe((user: IUser | null) => {
        if (user?.emailConfirmed) {
          if (this.shipping.input()) this.appStepper()?.next();
        } else {
          const dialogData: IDialogData = {
            content: this.translationService.translate(TranslationKeys.Checkout.EmailConfirmContent),
            title: this.translationService.translate(TranslationKeys.Checkout.EmailConfirmTitle),
            showConfirmationButtons: false
          };
          const dialogRef = this.dialog.open<DialogComponent, IDialogData>(DialogComponent, { data: dialogData });
          dialogRef.afterClosed().pipe(takeUntil(this.destroy$)).subscribe();
        }
      });
    });
  }
}
