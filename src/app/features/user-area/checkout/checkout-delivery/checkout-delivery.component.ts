import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { CdkStepperModule } from '@angular/cdk/stepper';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { CheckoutShipping } from '../checkout-shipping';
import { CheckoutShippingQuoteComponent } from './checkout-shipping-quote.component';

@Component({
  selector: 'app-checkout-delivery',
  templateUrl: './checkout-delivery.component.html',
  styleUrls: ['./checkout-delivery.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [TranslatePipe, MatButtonModule, MatIconModule, CdkStepperModule, CheckoutShippingQuoteComponent]
})
export class CheckoutDeliveryComponent {
  protected readonly TranslationKeys = TranslationKeys;
  protected readonly shipping = inject(CheckoutShipping);
}