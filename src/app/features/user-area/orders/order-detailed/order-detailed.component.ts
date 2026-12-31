import { AccountService } from 'src/app/core/services/account.service';
import { identityChanged } from 'src/app/core/services/workflow.service';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { OrderWorkflowComponent } from 'src/app/shared/components/workflow/order-workflow.component';
import { DestroyRef } from '@angular/core';
import { Subscription, takeUntil } from 'rxjs';
import { OrderCorrectionsComponent } from 'src/app/shared/components/returns/order-corrections.component';
import { OrderReturnsComponent } from 'src/app/shared/components/returns/order-returns.component';
import { AfterSaleOrderComponent } from 'src/app/shared/components/after-sale-order/after-sale-order.component';
import { OrderTotalsComponent } from 'src/app/shared/components/order-totals/order-totals.component';
import { BasketSummaryComponent } from 'src/app/shared/components/basket-summary/basket-summary.component';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { DatePipe } from '@angular/common';

import { RouterModule } from '@angular/router';
import { BreadcrumbService } from 'xng-breadcrumb';
import { ActivatedRoute } from '@angular/router';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, distinctUntilChanged, EMPTY, map, of, switchMap } from 'rxjs';
import { IOrder } from 'src/app/shared/models/order';
import { IInvoice } from 'src/app/shared/models/invoice';
import { OrdersService } from 'src/app/core/services/orders.service';
import { InvoiceService } from 'src/app/core/services/invoice.service';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { TranslationService } from 'src/app/core/i18n/translation.service';

@Component({
    selector: 'app-order-detailed',
    templateUrl: './order-detailed.component.html',
    styleUrls: ['./order-detailed.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: true,
  imports: [OrderWorkflowComponent, AfterSaleOrderComponent, OrderCorrectionsComponent, OrderReturnsComponent, TranslatePipe, RouterModule, OrderTotalsComponent, BasketSummaryComponent, MatCardModule, MatButtonModule, MatIconModule, DatePipe]
})
export class OrderDetailedComponent {
  protected readonly TranslationKeys = TranslationKeys;

  readonly unavailable = signal(false);
  order = signal<IOrder | undefined>(undefined);
  invoice = signal<IInvoice | undefined>(undefined);

  private orderService      = inject(OrdersService);
  private invoiceService    = inject(InvoiceService);
  private activatedRoute    = inject(ActivatedRoute);
  private breadcrumbService = inject(BreadcrumbService);
  private translationService = inject(TranslationService);

  readonly progressRevision = signal(0);
  readonly pdfFailed = signal(false);
  readonly invoiceFailed = signal(false);
  private readonly destroy = inject(DestroyRef);
  private download?:Subscription;
  t(key:string) { return operationsText(this.translationService,key); }

  constructor() {
    const changed = identityChanged(inject(AccountService));
    changed.pipe(takeUntilDestroyed()).subscribe(() => {
      this.download?.unsubscribe();
      this.invoice.set(undefined);
      this.order.set(undefined);
      this.breadcrumbService.set('@OrderDetailed', '');
      this.unavailable.set(true);
    });
    // Route reuse must clear the previous buyer-visible details and cancel both outstanding reads.
    this.activatedRoute.paramMap.pipe(
      map(params => Number(params.get('id'))),
      distinctUntilChanged(),
      switchMap(id => {
        this.download?.unsubscribe();
        this.pdfFailed.set(false);
        this.invoiceFailed.set(false);
        this.order.set(undefined);
        this.invoice.set(undefined);
        this.unavailable.set(false);
        this.breadcrumbService.set('@OrderDetailed', '');
        if (!Number.isSafeInteger(id) || id <= 0) {
          this.unavailable.set(true);
          return EMPTY;
        }
        return this.orderService.getOrderDetailed(id).pipe(
          catchError(() => of(null)),
          switchMap(order => {
            if (!order || order.id !== id) {
              this.unavailable.set(true);
              return EMPTY;
            }
            this.order.set(order);
            this.breadcrumbService.set('@OrderDetailed',
              this.translationService.translate(TranslationKeys.Orders.DetailCrumb, [order.id, order.status]));
            return this.invoiceService.getInvoiceForOrder(id).pipe(
              map(invoice => invoice?.orderId === id ? invoice : null),
              catchError(() => { this.invoiceFailed.set(true); return of(null); }));
          }),
        );
      }),
      takeUntil(changed), takeUntilDestroyed(),
    ).subscribe(invoice => this.invoice.set(invoice ?? undefined));
  }

  downloadInvoicePdf(): void {
    const inv = this.invoice();
    const order = this.order();
    if (!inv || !order) {
      return;
    }
    this.pdfFailed.set(false);
    this.download?.unsubscribe();
    this.download = this.invoiceService.getInvoicePdfForOrder(order.id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: (blob) => this.invoiceService.savePdf(blob, inv.invoiceNumber),
      error: () => this.pdfFailed.set(true)
    });
  }
}
