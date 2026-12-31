import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { FinanceCase, FinanceRow, FinanceService, FinanceWrite, FinancialView, Preview,
  Remedy, Selection, Source } from 'src/app/core/services/finance.service';
import { MoneyPipe } from 'src/app/shared/pipes/money.pipe';
import { OperationsDisplay, OperationsNavComponent } from './operations-ui';

interface RangeEditor {
  source:Source; first:number; last:number; start:number; count:number; amount:number|null;
  remaining:number; caseItemId:string|null;
}

@Component({
  standalone:true, imports:[OperationsNavComponent,RouterLink,FormsModule,MatButtonModule,MoneyPipe,NgTemplateOutlet],
  styleUrls:['../../../../shared/components/returns/returns.scss','./finance.component.scss'],
  templateUrl:'./finance.component.html'
})
export class FinanceComponent extends OperationsDisplay implements OnInit {
  private readonly api = inject(FinanceService);
  private readonly destroy = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  readonly rows = signal<FinanceRow[]>([]);
  readonly view = signal<FinancialView|null>(null);
  readonly preview = signal<Preview|null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly saved = signal('');
  readonly kinds = ['Return','Cancellation','Concession','NoReturn','Freight'];
  order?:number;
  page = 0;
  draft = this.empty();
  ranges:RangeEditor[] = [];
  confirmed = false;
  proof = '';
  note = '';
  withdrawn = false;
  claim = '';
  retry?:{order:number; action:string; body:FinanceWrite};
  private previewed = '';

  ngOnInit() {
    this.page = Number(this.route.snapshot.queryParamMap.get('page')) || 0;
    const id = Number(this.route.snapshot.queryParamMap.get('order'));
    if (Number.isSafeInteger(id) && id > 0) this.review(id);
    else this.queue(this.page);
  }

  private empty():Remedy {
    return {remedyKey:'',kind:'Return',caseId:null,reason:'',policyReference:'',selections:[]};
  }
  queue(page = 0) {
    if (this.busy()) return;
    this.view.set(null);
    this.retry = undefined;
    this.saved.set('');
    this.error.set('');
    this.busy.set(true);
    this.api.queue(page).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: rows => { this.page = page; this.rows.set(rows); this.busy.set(false); },
      error: () => this.failed()
    });
  }
  review(id?:number, afterSave = false) {
    if (!id || id < 1 || !Number.isSafeInteger(id) || this.busy()) return;
    this.order = id;
    this.view.set(null);
    this.retry = undefined;
    this.draft = this.empty();
    this.proof = this.note = this.claim = '';
    this.withdrawn = false;
    if (!afterSave) this.saved.set('');
    this.calculate(id,null);
  }
  changed(clearLines = false) {
    this.confirmed = false;
    this.previewed = '';
    this.preview.set(null);
    if (clearLines) this.draft.selections = [];
  }
  private calculate(order:number, remedy:Remedy|null) {
    if (this.busy()) return;
    this.changed();
    this.busy.set(true);
    this.error.set('');
    const submitted = JSON.stringify(remedy);
    this.api.preview(order,remedy).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: result => {
        if (result.view.orderId !== order) { this.view.set(null); this.failed(); return; }
        const scope = this.route.snapshot.queryParamMap.get('case');
        if (scope && !remedy) {
          const linked = result.view.cases.find(c=>c.id===scope);
          if (!linked) { this.view.set(null); this.failed(409); return; }
          this.draft.caseId = linked.id;
          this.draft.kind = this.cancellation(linked) ? 'Cancellation' : 'Return';
        }
        this.view.set(result.view);
        this.busy.set(false);
        this.ranges = result.view.sources.flatMap(source => source.budget.available.map(r => ({
          source, first:r.firstUnit+1, last:r.firstUnit+r.quantity, start:r.firstUnit+1,
          count:r.quantity, amount:null, remaining:r.remainingMinor, caseItemId:null
        })));
        if (remedy && submitted === JSON.stringify(this.draft)) {
          this.previewed = submitted;
          this.preview.set(result);
        }
      },
      error: err => this.failed(err.status)
    });
  }
  private failed(status?:number) {
    this.busy.set(false);
    this.changed();
    this.error.set(status === 409 || status === 422 || status === 400 ? 'FChanged' : 'FFailure');
  }
  cancellation(c:FinanceCase) { return ['Cancellation','Checkout'].includes(c.kind); }
  caseText(c:FinanceCase) {
    const prefix = this.cancellation(c) ? 'F' : 'R';
    return this.t(prefix+c.kind)+' · '+this.t(prefix+c.state)+' · '+c.id.slice(0,8);
  }
  get linked() { return this.draft.kind==='Return' || this.draft.kind==='Cancellation' ||
    this.draft.kind==='NoReturn' && !!this.draft.caseId; }
  caseLines(source:Source) {
    return this.view()?.cases.find(c=>c.id===this.draft.caseId)?.lines.filter(l=>
      l.orderItemId===source.orderItemId && l.eligible>0) ?? [];
  }
  add(row:RangeEditor) {
    const freight = row.source.budget.component==='Freight';
    const price = !freight && this.draft.kind==='Concession';
    const quantity = freight ? 0 : price ? 1 : row.count;
    const amount = freight || price ? row.amount : null;
    const line = this.linked && !freight ? this.caseLines(row.source).find(l=>l.id===row.caseItemId) : null;
    if (price && !amount || amount!=null && (!Number.isSafeInteger(amount) || amount<=0 || amount>row.remaining) ||
        !freight && (this.draft.kind==='Freight' || !Number.isSafeInteger(row.start) || row.start<row.first ||
          !Number.isSafeInteger(quantity) || quantity<=0 || row.start+quantity-1>row.last ||
          this.linked && (!line || quantity>line.eligible))) {
      this.error.set('FChanged');
      return;
    }
    this.error.set('');
    this.changed();
    this.draft.selections.push({component:freight?'Freight':price?'Price':'Units',
      sourceOrdinal:row.source.budget.sourceOrdinal, firstUnit:freight?0:row.start-1,
      quantity,amountMinor:amount,caseItemId:line?.id ?? null});
  }
  describe(r:Selection) {
    const s = this.view()?.sources.find(x=>x.budget.sourceOrdinal===r.sourceOrdinal &&
      (r.component==='Freight')===(x.budget.component==='Freight'));
    if (r.component==='Freight') return this.t('FFreight')+' · '+(s?.budget.rateBps ?? 0)/100+'%';
    return (s?.name ?? '')+' #'+s?.orderItemId+' · '+this.t('F'+r.component)+' '+
      (r.firstUnit+1)+'–'+(r.firstUnit+r.quantity)+(r.caseItemId?' · '+r.caseItemId.slice(0,8):'');
  }
  requestPreview() {
    if (this.view() && this.draft.selections.length) this.calculate(this.view()!.orderId,structuredClone(this.draft));
  }
  authorize() {
    const p = this.preview();
    if (!this.confirmed || !p?.previewHash || p.view.block || !p.view.reservationsEnabled ||
        this.previewed !== JSON.stringify(this.draft)) { this.failed(409); return; }
    this.send('authorize',{commandId:crypto.randomUUID(),expectedRevision:p.view.revision,
      previewHash:p.previewHash,remedy:structuredClone(this.draft)});
  }
  withdraw() {
    const v = this.view();
    if (!this.withdrawn || !v?.voidableId || !this.proof.trim() || !this.note.trim()) return;
    this.send(v.voidableId+'/withdraw',{commandId:crypto.randomUUID(),expectedRevision:v.revision,
      reason:this.note,withdrawalReference:this.proof});
  }
  record() {
    if (this.claim.trim()) this.send('claims',{commandId:crypto.randomUUID(),reason:this.claim});
  }
  private send(action:string,body:FinanceWrite) {
    if (this.retry || this.busy() || !this.view()?.enabled) return;
    this.retry = {order:this.view()!.orderId,action,body};
    this.resend();
  }
  resend() {
    if (!this.retry || this.busy()) return;
    const {order,action,body} = this.retry;
    this.busy.set(true);
    this.saved.set('');
    this.error.set('');
    this.changed();
    this.api.write(order,action,body).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: result => {
        this.busy.set(false);
        this.saved.set('F'+result.action);
        this.review(order,true);
      },
      error: err => {
        if (!err.status || err.status>=500 || err.status===408) {
          this.busy.set(false);
          this.error.set('FUnknown');
        } else {
          this.retry = undefined;
          this.failed(err.status);
        }
      }
    });
  }
}
