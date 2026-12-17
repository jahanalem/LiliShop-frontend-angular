import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { firstValueFrom } from 'rxjs';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { MoneyPipe } from 'src/app/shared/pipes/money.pipe';
import { CheckoutShipping } from '../checkout-shipping';

@Component({
  selector: 'app-checkout-shipping-quote',
  standalone: true,
  imports: [MatButtonModule, MoneyPipe, TranslatePipe],
  templateUrl: './checkout-shipping-quote.component.html',
  styleUrl: './checkout-shipping-quote.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CheckoutShippingQuoteComponent {
  protected readonly text = TranslationKeys.Checkout.ShippingQuote;
  protected readonly shipping = inject(CheckoutShipping);
  private readonly checkout = inject(CheckoutService);
  protected readonly cancelling = signal(false);
  protected readonly cancelFailed = signal(false);

  protected async cancelSaved(id: string): Promise<void> {
    if (this.cancelling() || this.shipping.cancellableId() !== id) return;
    this.cancelling.set(true);
    try {
      const result = await firstValueFrom(this.checkout.cancelSavedCheckout(id));
      this.cancelFailed.set(result?.state !== 'Cancelled');
      this.shipping.checkAgain();
    } catch {
      this.cancelFailed.set(true);
    } finally {
      this.cancelling.set(false);
    }
  }
}
