import { Component, DestroyRef, ElementRef, inject, OnInit, signal, ViewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { RefundAction, RefundCommand, RefundDesk, RefundObligation, RefundQueue,
  RefundsService } from 'src/app/core/services/refunds.service';
import { MoneyPipe } from 'src/app/shared/pipes/money.pipe';
import { OperationsDisplay, OperationsNavComponent } from './operations-ui';

interface Selection { action:RefundAction; obligation:RefundObligation|null; revision:string }

const reviewMessages = new Set(['paypal_exposure', 'paypal_window', 'paypal_failure', 'adverse_change']);

@Component({
  standalone:true, imports:[OperationsNavComponent,FormsModule,MatButtonModule,MoneyPipe,RouterLink,NgTemplateOutlet],
  styleUrls:['../../../../shared/components/returns/returns.scss','./finance.component.scss'],
  templateUrl:'./refunds.component.html'
})
export class RefundsComponent extends OperationsDisplay implements OnInit {
  private readonly api = inject(RefundsService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  readonly queue = signal<RefundQueue|null>(null);
  readonly desk = signal<RefundDesk|null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly saved = signal('');
  readonly actions = ['Submit','Replace','Match'] as const;
  order = 0;
  page = 0;
  search:number|null = null;
  reason = '';
  verified = false;
  externalId = '';
  selection?:Selection;
  retry?:RefundCommand;

  @ViewChild('review') set review(panel:ElementRef<HTMLElement>|undefined) {
    panel?.nativeElement.focus();
  }

  ngOnInit() {
    this.page = Number(this.route.snapshot.queryParamMap.get('page')) || 0;
    this.open(Number(this.route.snapshot.queryParamMap.get('order')),this.page);
  }
  open(order:number|null,page = this.page,afterSave=false) {
    if (this.busy()) return;
    this.discard();
    this.queue.set(null);
    this.desk.set(null);
    this.error.set('');
    if (!afterSave) this.saved.set('');
    this.order = order && Number.isSafeInteger(order) && order>0 ? order : 0;
    this.page = page;
    this.busy.set(true);
    const error = (e:{status:number})=>{this.busy.set(false); this.error.set(this.failure(e.status));};
    if (this.order) {
      this.api.desk(this.order).pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next:v=>{
          this.busy.set(false);
          if (v.orderId===this.order && v.revision) this.desk.set(v);
          else this.error.set('RefundChanged');
        },error
      });
    } else {
      this.api.queue(this.page).pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next:v=>{this.queue.set(v); this.busy.set(false);},error
      });
    }
  }

  status(state:string) {
    const key = 'Refund'+state;
    const label = this.t(key);
    return label===key ? state : label;
  }
  providerStatus(state:string) {
    return this.status(state==='requires_action' ? 'ActionRequired' : state.charAt(0).toUpperCase()+state.slice(1));
  }
  issueText(issue:string|null) {
    return issue && reviewMessages.has(issue) ? this.t('F'+issue) : issue;
  }
  document(state:string) {
    return this.t(state==='Ready' ? 'DReady' : 'F'+state);
  }
  allowed(action:RefundAction,item:RefundObligation|null) {
    const v = this.desk();
    if (!v?.reconciliation) return false;
    if (action==='Reconcile') return item===null;
    if (!item || !v.adjustments.includes(item) || !item.actions.includes(action)) return false;
    if (action==='Match') return v.external.length>0;
    return v.submission && (action==='Replace' || action==='Submit' && !v.issue && v.rawRemainingMinor>=0);
  }
  choose(action:RefundAction,item:RefundObligation|null) {
    if (this.busy() || this.selection || this.retry || !this.allowed(action,item)) return;
    this.saved.set('');
    this.error.set('');
    this.selection = {action,obligation:item,revision:this.desk()!.revision};
  }
  discard() {
    this.selection = this.retry = undefined;
    this.reason = this.externalId = '';
    this.verified = false;
  }
  get selectedExternal() { return this.desk()?.external.find(x=>x.id===this.externalId); }
  get ready() {
    const s = this.selection;
    return !!s && !this.busy() && !this.retry && !!this.reason.trim() && this.verified &&
      s.revision===this.desk()?.revision && this.allowed(s.action,s.obligation) &&
      (s.action!=='Match' || !!this.selectedExternal);
  }
  authorize() {
    const s = this.selection;
    if (!s || !this.ready) return;
    this.retry = {commandId:crypto.randomUUID(),expectedRevision:s.revision,action:s.action,
      adjustmentId:s.obligation?.id ?? null,reason:this.reason.trim(),
      ...(s.action==='Match'?{externalId:this.externalId}:{})};
    this.send();
  }

  // An ambiguous HTTP response can only replay the identical administrative command.
  send() {
    const request = this.retry;
    if (!request || this.busy() || this.order!==this.desk()?.orderId) return;
    this.error.set('');
    this.busy.set(true);
    this.api.decide(this.order,request).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next:()=>{
        this.busy.set(false);
        this.saved.set('RefundSaved');
        this.open(this.order,this.page,true);
      },
      error:e=>{
        this.busy.set(false);
        if (!e.status || e.status>=500 || e.status===408) {
          this.error.set('FUnknown');
          return;
        }
        this.discard();
        this.desk.set(null);
        this.error.set(e.status===409 ? 'RefundChanged' : this.failure(e.status));
      }
    });
  }
}
