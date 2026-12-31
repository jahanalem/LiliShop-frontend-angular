import { Component, DestroyRef, ElementRef, inject, OnInit, signal, ViewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { CorrectionsService, Desk, DocumentCommand, DocumentDecision,
  DocumentWork, ReviewRow } from 'src/app/core/services/corrections.service';
import { CorrectionCardComponent } from 'src/app/shared/components/returns/correction-card.component';
import { MoneyPipe } from 'src/app/shared/pipes/money.pipe';
import { OperationsDisplay, OperationsNavComponent } from './operations-ui';

interface Target { id:string|null; revision:number; action:string; reference:string }
interface Pending { order:number; id:string|null; command:DocumentCommand }

@Component({
  standalone:true, imports:[OperationsNavComponent,FormsModule,MatButtonModule,MoneyPipe,RouterLink,CorrectionCardComponent],
  styleUrls:['../../../../shared/components/returns/returns.scss'], templateUrl:'./corrections.component.html'
})
export class CorrectionsComponent extends OperationsDisplay implements OnInit {
  private readonly api = inject(CorrectionsService);
  private readonly destroy = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  readonly rows = signal<ReviewRow[]>([]);
  readonly view = signal<Desk|null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly saved = signal(false);
  order = 0;
  search:number|null = null;
  page = 0;
  @ViewChild('reasonInput') set input(field:ElementRef<HTMLInputElement>|undefined) {
    field?.nativeElement.focus();
  }
  target?:Target;
  retry?:Pending;
  reason = '';
  basis = '';
  effective = '';
  period = '';
  verified = false;

  ngOnInit() {
    this.page = Number(this.route.snapshot.queryParamMap.get('page')) || 0;
    this.open(Number(this.route.snapshot.queryParamMap.get('order')),this.page);
  }
  open(id:number|null = 0,page=0) {
    if (this.busy()) return;
    this.retry = this.target = undefined;
    this.error.set('');
    this.view.set(null);
    this.rows.set([]);
    this.order = id && Number.isSafeInteger(id) && id>0 ? id : 0;
    this.busy.set(true);
    const error = (e:{status:number})=>{this.busy.set(false); this.error.set(this.failure(e.status));};
    if (this.order) {
      this.api.desk(this.order).pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next:v=>{this.view.set(v); this.busy.set(false);}, error
      });
    } else {
      this.page = page;
      this.saved.set(false);
      this.api.queue(page).pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next:v=>{this.rows.set(v); this.busy.set(false);}, error
      });
    }
  }

  state(name:string) { return this.t(['AwaitOriginal','Review','Issued','NotRequired','AwaitBasis'].includes(name)?'F'+name:'D'+name); }
  remedy(id:string|null) { return this.view()?.decisions.find(d=>d.id===id)?.remedy; }

  actions(v:Desk,d:DocumentDecision) {
    if (!v.enabled || d.cashState==='Voided' || d.documentState==='Issued') return [];
    if (d.documentState==='Ready') return v.issuance ? ['Issue','Reopen'] : ['Reopen'];
    if (d.documentState==='NotRequired') return ['Reopen'];
    return [v.invoiceId?'Ready':'AwaitOriginal','AwaitBasis','NotRequired',...(d.accountingState==='Assessment'?['Reopen']:[])];
  }
  recovery(work:DocumentWork) {
    if (!this.view()?.enabled) return [];
    if (work.document.pdfState==='Review') return ['RetryPdf'];
    if (work.mailState==='Review') return ['RetryMail'];
    return work.mailState==='UnknownDelivery' ? ['ConfirmedAbsent','ConfirmedAccepted'] : [];
  }
  choose(action:string,id:string|null,revision:number,reference:string) {
    this.target = {action,id,revision,reference};
    this.reason = this.basis = this.effective = this.period = '';
    this.verified = false;
    this.saved.set(false);
    this.error.set('');
  }
  get determination() { return this.target?.action==='Ready' || this.target?.action==='NotRequired'; }
  get valid() {
    return this.verified && !!this.reason.trim() &&
      (!this.determination || !!(this.basis.trim() && this.period.trim() && this.effective));
  }
  submit() {
    const target = this.target, v = this.view();
    if (!v?.enabled || !target || !this.valid || this.retry || this.busy()) return;
    const command:DocumentCommand = {commandId:crypto.randomUUID(), action:target.action, invoiceId:v.invoiceId,
      reason:this.reason.trim(), expectedRevision:target.revision};
    if (this.determination) Object.assign(command,{basis:this.basis.trim(),period:this.period.trim(),effectiveDate:this.effective});
    this.send({order:this.order,id:target.id,command});
  }
  send(request:Pending) {
    if (this.busy() || request.order!==this.order) return;
    this.busy.set(true);
    this.error.set('');
    this.api.decide(request.order,request.id,request.command).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next:()=>{this.busy.set(false); this.saved.set(true); this.open(request.order);},
      error:e=>{
        this.busy.set(false);
        this.retry = undefined;
        if (!e.status || e.status>=500 || e.status===408) {
          this.retry = request;
          this.error.set('FUnknown');
        } else if (e.status===409) {
          this.view.set(null);
          this.target = undefined;
          this.error.set('DConflict');
        } else this.error.set(this.failure(e.status));
      }
    });
  }
}
