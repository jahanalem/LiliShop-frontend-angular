import { DatePipe, DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, Input, OnChanges, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { OrderWorkflow, WorkflowService } from 'src/app/core/services/workflow.service';
import { MoneyPipe } from '../../pipes/money.pipe';

type VisibleProgress = Pick<OrderWorkflow,'orderId'|'orderedAt'|'paidAt'|'invoicedAt'|'asOf'|'lines'|'canCancel'>;

@Component({
  selector:'app-order-workflow', standalone:true, imports:[DatePipe,MoneyPipe,MatButtonModule,RouterLink],
  changeDetection:ChangeDetectionStrategy.OnPush,
  templateUrl:'./order-workflow.component.html', styleUrl:'./workflow.scss'
})
export class OrderWorkflowComponent implements OnChanges {
  @Input({required:true}) orderId!:number;
  @Input() staff = false;
  @Input() refresh = 0;
  @Input() projection?: VisibleProgress;
  private readonly api = inject(WorkflowService);
  private readonly translation = inject(TranslationService);
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private request?: Subscription;
  private previous:(number|undefined)[] = [];
  readonly view = signal<(VisibleProgress & Partial<OrderWorkflow>)|null>(null);
  readonly busy = signal(false);
  readonly error = signal(false);
  readonly older = signal(false);

  t(key:string) { return operationsText(this.translation,key); }
  ngOnChanges() { this.load(); }

  load(cursors:(number|undefined)[] = []) {
    this.request?.unsubscribe();
    if (this.projection) {
      this.view.set(this.projection.orderId === this.orderId ? this.projection : null);
      return;
    }
    this.error.set(false);
    this.busy.set(true);
    this.view.set(null);
    const id = this.orderId;
    this.request = this.api.order(id,this.staff,cursors.at(-1)).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next:v=>{
        this.busy.set(false);
        if (v?.orderId !== id || !Array.isArray(v.lines)) { this.error.set(true); return; }
        this.previous = cursors;
        this.older.set(cursors.length > 0);
        this.view.set(v);
      },
      error:()=>{this.error.set(true); this.busy.set(false);}
    });
  }

  history(back:boolean) {
    const end = this.view()?.history?.at(-1)?.id;
    if (back || end) this.load(back ? this.previous.slice(0,-1) : [...this.previous,end]);
  }

  focus(id:string) {
    const section = this.document.getElementById(id);
    section?.focus({preventScroll:true});
    section?.scrollIntoView?.({block:'start'});
  }
}
