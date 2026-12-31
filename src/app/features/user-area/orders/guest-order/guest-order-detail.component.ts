import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { catchError, of } from 'rxjs';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import type { Correction } from 'src/app/core/services/corrections.service';
import { LanguageService } from 'src/app/core/services/language.service';
import { ReturnsService } from 'src/app/core/services/returns.service';
import { AfterSaleOrderComponent } from 'src/app/shared/components/after-sale-order/after-sale-order.component';
import { OrderTotalsComponent } from 'src/app/shared/components/order-totals/order-totals.component';
import { CorrectionCardComponent } from 'src/app/shared/components/returns/correction-card.component';
import { DeclarationComponent } from 'src/app/shared/components/returns/declaration.component';
import { OrderRefundsComponent } from 'src/app/shared/components/returns/order-refunds.component';
import { ReturnDetailComponent } from 'src/app/shared/components/returns/return-detail.component';
import { OrderWorkflowComponent } from 'src/app/shared/components/workflow/order-workflow.component';
import { MoneyPipe } from 'src/app/shared/pipes/money.pipe';
import { GuestDocument, GuestOrderApi, OrderAction, OrderDetail } from './guest-order-api';

// Public declaration content is the only dependency of the guest return forms.
// Their reviewed commands leave through the step-up output, never a registered endpoint.
function returnContent() {
  const language = inject(LanguageService).currentCode();
  return { language, policy:toSignal(inject(GuestOrderApi).policy(language).pipe(catchError(()=>of(null)))) };
}

@Component({
  selector:'app-guest-order-detail',
  imports:[DatePipe,MatButtonModule,TranslatePipe,MoneyPipe,OrderTotalsComponent,OrderWorkflowComponent,
    AfterSaleOrderComponent,DeclarationComponent,ReturnDetailComponent,OrderRefundsComponent,CorrectionCardComponent],
  providers:[{provide:ReturnsService,useFactory:returnContent}],
  changeDetection:ChangeDetectionStrategy.OnPush,
  templateUrl:'./guest-order-detail.component.html', styleUrl:'./guest-order.component.scss'
})
export class GuestOrderDetailComponent {
  readonly detail = input.required<OrderDetail>();
  readonly canAct = input.required<boolean>();
  readonly action = output<OrderAction>();
  readonly download = output<GuestDocument>();
  readonly labels = TranslationKeys.GuestOrder;
  private readonly translations = inject(TranslationService);
  delivery(status?: string) { return operationsText(this.translations, 'RParcel' + (status ?? 'Unknown')); }
  readonly shipping = TranslationKeys.Orders;
  readonly invoiceText = TranslationKeys.Invoice.Pdf;
  readonly correction = (doc:Pick<Correction,'id'>) => this.download.emit({correction:doc.id});
  readonly progress = computed(() => {
    const {workflow,cases,order}=this.detail();
    return { ...workflow, orderId:order.id, orderedAt:order.orderDate,
      canCancel:this.canAct() && cases.canCancel };
  });
}
