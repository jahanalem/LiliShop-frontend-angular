import { Component, inject, Input, OnChanges, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { FinanceService } from 'src/app/core/services/finance.service';
import { Subscription } from 'rxjs';
import { ReturnOrder } from 'src/app/core/services/returns.service';
import { DeclarationComponent } from './declaration.component';
import { ReturnDetailComponent } from './return-detail.component';
import { ReturnDisplay } from './return-display';

@Component({
  selector:'app-order-returns', standalone:true, imports:[DeclarationComponent, ReturnDetailComponent],
  styleUrls:['./returns.scss'], template:`
    @if (reserved()) { <p class="attention" role="status">{{reservationText()}}</p> }
    @if (data(); as view) {
      @if (api.policy()?.enabled || view.cases.length) {
        @for (l of view.balances; track key(l)) {
          <p>{{l.name}} · {{t('Parcel')}} <bdi>{{l.shipmentId}}</bdi> · {{t('Dispatched')}} {{l.dispatched}} · {{t('Available')}} {{l.available}}</p>
        }
        @if (api.policy()?.enabled) {
          <app-declaration [orderId]="orderId" [balances]="view.balances" (saved)="load()"/>
        }
        @for (c of view.cases; track c.id + '/' + c.revision) {
          <app-return-detail [detail]="c" [balances]="view.balances" (saved)="load()"/>
        }
      }
    }
    @if (error() && api.policy()?.enabled) { <p role="alert">{{t(error())}}</p> }`
})
export class OrderReturnsComponent extends ReturnDisplay implements OnChanges {
  @Input({required:true}) orderId!:number;
  readonly data = signal<ReturnOrder|null>(null);
  private readonly labels = inject(TranslationService);
  reservationText() { return operationsText(this.labels,'FProgress'); }
  private readonly finance = inject(FinanceService);
  private progress?:Subscription;
  readonly reserved = signal(false);
  private request?:Subscription;
  ngOnChanges() { this.data.set(null); this.load(); }
  load() {
    this.progress?.unsubscribe();
    this.reserved.set(false);
    this.progress = this.finance.progress(this.orderId).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: result => this.reserved.set(result?.hasOutstandingReservation === true), error: () => this.reserved.set(false)
    });
    this.request?.unsubscribe();
    this.error.set('');
    this.request = this.api.order(this.orderId).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: data => this.data.set(data), error: () => this.error.set('OrderUnavailable')
    });
  }
}
