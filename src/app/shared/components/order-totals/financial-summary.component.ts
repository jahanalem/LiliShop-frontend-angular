import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { FinancialSummary } from '../../models/financial-summary';
import { MoneyPipe } from '../../pipes/money.pipe';

@Component({
  selector: 'app-financial-summary',
  standalone: true,
  imports: [DecimalPipe, MoneyPipe, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (amounts(); as f) {
      <div class="detail">
        @if (f.productDiscountMinor) {
          <div>{{ labels.ProductDiscount | translate }} <bdi>{{ f.productDiscountMinor / 100 | money:currency() }}</bdi></div>
        }
        @if (f.orderDiscountMinor) {
          <div>{{ labels.OrderDiscount | translate }} <bdi>−{{ f.orderDiscountMinor / 100 | money:currency() }}</bdi></div>
        }
        @if (f.treatment === 'SmallBusinessExempt') {
          <span>{{ labels.Exempt | translate }}</span>
        } @else if (f.treatment === 'Taxable') {
          <small>{{ labels.Included | translate }}</small>
          <div>{{ labels.Net | translate }} <bdi>{{ f.netMinor / 100 | money:currency() }}</bdi></div>
          @for (bucket of f.rates; track bucket.rateBps) {
            <div>
              <span>{{ labels.Vat | translate }} <bdi>{{ bucket.rateBps / 100 | number:'1.0-2' }}%</bdi></span>
              <bdi>{{ bucket.taxMinor / 100 | money:currency() }}</bdi>
            </div>
          }
        }
      </div>
    }
  `,
  styles: `
    .detail { border-block-start: 1px solid var(--mat-sys-outline-variant, #ddd); margin-block: .75rem; padding-block-start: .65rem; font-size: .9rem; }
    .detail div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .25rem .75rem; margin-block: .3rem; }
    bdi { font-variant-numeric: tabular-nums; white-space: nowrap; }
  `
})
export class FinancialSummaryComponent {
  readonly amounts = input<FinancialSummary | null | undefined>();
  readonly currency = input<string | null | undefined>();
  protected readonly labels = TranslationKeys.Finance;
}
