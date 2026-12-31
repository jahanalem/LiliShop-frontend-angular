import { Component, DestroyRef, Input, OnChanges, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { of, Subscription, switchMap, map } from 'rxjs';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { FinanceService } from 'src/app/core/services/finance.service';
import { CustomerRefund, RefundsService } from 'src/app/core/services/refunds.service';
import { MoneyPipe } from '../../pipes/money.pipe';

@Component({
  selector:'app-order-refunds', standalone:true, imports:[MoneyPipe],
  styleUrls:['./returns.scss'], template:`
    @if (items().length) {
      <section class="panel" aria-live="polite">
        <h2>{{t('RefundTitle')}}</h2>
        @for (refund of items(); track refund.reference) {
          <p>
            <strong>{{t('Refund'+refund.state)}}</strong>
            @if (refund.amountMinor>0) { · <bdi>{{refund.amountMinor/100 | money:'eur'}}</bdi> }
          </p>
          @if (refund.state==='Confirmed') { <p>{{t('RefundBank')}}</p> }
          @if (refund.state==='Uncertain' || refund.state==='Review') {
            <p class="attention">{{t('RefundChecking')}}</p>
          }
        }
      </section>
    } @else if (reserved()) { <p class="attention" role="status">{{t('FProgress')}}</p> }
    @if (failed()) { <p role="alert">{{t('RefundUnavailable')}}</p> }
  `
})
export class OrderRefundsComponent implements OnChanges {
  @Input({required:true}) orderId!:number;
  @Input() projection?:CustomerRefund[];
  private readonly destroy = inject(DestroyRef);
  private readonly labels = inject(TranslationService);
  private readonly refunds = inject(RefundsService);
  private readonly finance = inject(FinanceService);
  private request?:Subscription;
  readonly items = signal<CustomerRefund[]>([]);
  readonly reserved = signal(false);
  readonly failed = signal(false);

  t(key:string) { return operationsText(this.labels,key); }
  ngOnChanges() {
    this.request?.unsubscribe();
    this.items.set([]);
    this.reserved.set(false);
    this.failed.set(false);
    if (this.projection) { this.items.set(this.projection); return; }
    const order = this.orderId;
    this.request = this.refunds.mine(order).pipe(
      // Preserve the earlier notice for a reservation without a detailed progress record.
      switchMap(items=>items.length ? of({items,reserved:false}) :
        this.finance.progress(order).pipe(map(r=>({items,reserved:r?.hasOutstandingReservation===true})))),
      takeUntilDestroyed(this.destroy)
    ).subscribe({
      next:r=>{this.items.set(r.items);this.reserved.set(r.reserved);},
      error:()=>this.failed.set(true)
    });
  }
}
