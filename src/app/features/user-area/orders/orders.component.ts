import { AccountService } from 'src/app/core/services/account.service';
import { identityChanged } from 'src/app/core/services/workflow.service';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DestroyRef } from '@angular/core';
import { takeUntil } from 'rxjs';
import { MoneyPipe } from 'src/app/shared/pipes/money.pipe';
import { MatButtonModule } from '@angular/material/button';
import { MatTableModule } from '@angular/material/table';
import { MatCardModule } from '@angular/material/card';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';

import { Component, OnInit, signal, ChangeDetectionStrategy, inject } from '@angular/core';
import { OrdersService } from 'src/app/core/services/orders.service';
import { IOrder } from 'src/app/shared/models/order';


import { MatChipsModule } from '@angular/material/chips';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';

@Component({
    selector: 'app-orders',
    templateUrl: './orders.component.html',
    styleUrls: ['./orders.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: true,
  imports: [MoneyPipe, TranslatePipe, CommonModule, RouterModule, MatChipsModule, MatButtonModule, MatTableModule, MatCardModule]
})
export class OrdersComponent implements OnInit {
  protected readonly TranslationKeys = TranslationKeys;

  orders = signal<IOrder[]>([]);
  displayedColumns: string[] = ['orderId', 'date', 'total', 'status', 'shipping', 'action'];
  private orderService = inject(OrdersService);

  shippingLabel(status: IOrder['shippingStatus']): string {
    return TranslationKeys.Orders[status ?? 'HistoryUnavailable'];
  }

  readonly loading = signal(true);
  readonly failed = signal(false);
  private readonly destroy = inject(DestroyRef);
  private readonly messages = inject(TranslationService);
  private readonly changed = identityChanged(inject(AccountService));

  t(key:string) { return operationsText(this.messages,key); }
  ngOnInit(): void {
    this.changed.pipe(takeUntilDestroyed(this.destroy)).subscribe(() => {
      this.orders.set([]); this.failed.set(true); this.loading.set(false);
    });
    this.getOrders();
  }

  getOrders() {
    return this.orderService.getOrdersForUser().pipe(takeUntil(this.changed),takeUntilDestroyed(this.destroy)).subscribe({
      next: (orders: IOrder[]) => {
        this.orders.set(orders); this.loading.set(false);
      },
      error: () => { this.failed.set(true); this.loading.set(false); }
    });
  }
}