import { Component, Input, OnChanges, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { OrderRefundsComponent } from './order-refunds.component';
import { Subscription } from 'rxjs';
import { ReturnOrder } from 'src/app/core/services/returns.service';
import { DeclarationComponent } from './declaration.component';
import { ReturnDetailComponent } from './return-detail.component';
import { ReturnDisplay } from './return-display';

@Component({
  selector:'app-order-returns', standalone:true, imports:[DeclarationComponent, ReturnDetailComponent, OrderRefundsComponent],
  styleUrls:['./returns.scss'], template:`
    <app-order-refunds [orderId]="orderId" />
    @if (data(); as view) {
      @if (!api.policy()?.enabled) { <p>{{t('Paused')}}</p> }
      @if (api.policy()?.enabled || view.cases.length) {
        @for (l of view.balances; track key(l)) {
          <p>{{l.name}} · {{t('Parcel')}} <bdi>{{l.shipmentId}}</bdi> · {{t('Dispatched')}} {{l.dispatched}} · {{t('Available')}} {{l.available}}</p>
        }
        @if (api.policy()?.enabled) {
          <app-declaration [orderId]="orderId" [balances]="view.balances" (saved)="load(); changed.emit()"/>
        }
        @for (c of view.cases; track c.id + '/' + c.revision) {
          <app-return-detail [detail]="c" [balances]="view.balances" (saved)="load(); changed.emit()"/>
        }
      }
    }
    @if (error()) { <p role="alert">{{t(error())}}</p> }`
})
export class OrderReturnsComponent extends ReturnDisplay implements OnChanges {
  @Input({required:true}) orderId!:number;
  readonly changed = output<void>();
  readonly data = signal<ReturnOrder|null>(null);
  private request?:Subscription;
  ngOnChanges() { this.data.set(null); this.load(); }
  load() {
    this.request?.unsubscribe();
    this.error.set('');
    this.request = this.api.order(this.orderId).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: data => this.data.set(data), error: () => this.error.set('OrderUnavailable')
    });
  }
}
