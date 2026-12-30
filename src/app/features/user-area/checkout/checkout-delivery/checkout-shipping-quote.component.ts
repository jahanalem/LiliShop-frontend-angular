import { TranslationService } from 'src/app/core/i18n/translation.service';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { MoneyPipe } from 'src/app/shared/pipes/money.pipe';
import { CheckoutShipping } from '../checkout-shipping';

@Component({
  selector: 'app-checkout-shipping-quote',
  standalone: true,
  imports: [MatButtonModule, MoneyPipe, TranslatePipe, RouterLink],
  templateUrl: './checkout-shipping-quote.component.html',
  styleUrl: './checkout-shipping-quote.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CheckoutShippingQuoteComponent {
  private readonly i18n = inject(TranslationService);
  protected pendingText() { return operationsText(this.i18n, 'CasePending'); }
  protected readonly text = TranslationKeys.Checkout.ShippingQuote;
  protected readonly order = TranslationKeys.Orders.Order;
  protected readonly shipping = inject(CheckoutShipping);
  private readonly checkout = inject(CheckoutService);
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);

  protected async separate(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.failed.set(false);
    try {
      await this.shipping.separateOrder();
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }

  protected async cancelSaved(id: string): Promise<void> {
    if (this.busy() || this.shipping.cancellableId() !== id) return;
    this.busy.set(true);
    try {
      const result = await firstValueFrom(this.checkout.cancelSavedCheckout(id));
      this.failed.set(!result || !['Cancelled', 'CancelPending', 'PaymentVerified', 'Verifying', 'ReviewRequired'].includes(result.state));
      this.shipping.checkAgain();
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
