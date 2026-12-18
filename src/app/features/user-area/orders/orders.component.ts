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

  ngOnInit(): void {
    this.getOrders();
  }

  getOrders() {
    return this.orderService.getOrdersForUser().subscribe({
      next: (orders: IOrder[]) => {
        this.orders.set(orders);
      },
      error: error => { console.error(error); }
    });
  }
}