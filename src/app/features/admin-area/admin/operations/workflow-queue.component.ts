import { Component, ChangeDetectionStrategy, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { Subject, catchError, combineLatest, of, startWith, switchMap, timer } from 'rxjs';
import { WorkflowService, WorkPage, WorkRow } from 'src/app/core/services/workflow.service';
import { OperationsNavComponent, OperationsDisplay } from './operations-ui';
import { validWorkflowScope } from './workflow-outlet.component';

@Component({
  standalone:true, imports:[OperationsNavComponent,FormsModule,RouterLink,MatButtonModule],
  changeDetection:ChangeDetectionStrategy.OnPush,
  templateUrl:'./workflow-queue.component.html', styleUrl:'../../../../shared/components/workflow/workflow.scss'
})
export class WorkflowQueueComponent extends OperationsDisplay {
  private readonly api = inject(WorkflowService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly reload = new Subject<void>();
  readonly filters = ['Overdue','Due','Unmatched','Stops','Custody','Receipt','Inspection','Stock',
    'Remedies','Held','Refunds','Accounting','Pdf','Delivery','Notices','Incidents'];
  readonly data = signal<WorkPage|null>(null);
  readonly stale = signal(false);
  readonly error = signal('');
  filter = '';
  order?:number;
  editedOrder?:number|null;
  private page = 0;
  context = {};

  constructor() {
    super();
    const destroy = inject(DestroyRef);
    combineLatest([this.route.queryParamMap,this.reload.pipe(startWith(null))]).pipe(
      switchMap(([q])=>{
        this.error.set('');
        this.data.set(null);
        this.stale.set(false);
        this.filter = q.get('filter') ?? 'Overdue';
        this.order = q.has('order') ? Number(q.get('order')) : undefined;
        this.editedOrder = this.order;
        this.context = {};
        const page = this.page = Number(q.get('page') ?? 0);
        if (!validWorkflowScope(q) || !this.filters.includes(this.filter)) {
          this.error.set('InvalidFilters');
          return of(null);
        }
        this.context = {wf:this.filter,wp:page,wo:this.order};
        return this.api.queue(this.filter,page,this.order).pipe(catchError(e=>{
          this.error.set(this.failure(e.status));
          return of(null);
        }));
      }),takeUntilDestroyed(destroy)
    ).subscribe(v=>{
      if (this.error()) return;
      if (!v || v.filter!==this.filter || v.page!==this.page || !Array.isArray(v.rows) ||
          v.rows.some(row=>!row || this.order!=null && row.orderId!==this.order) ||
          !Number.isSafeInteger(v.total) ||
          v.total<0 || !Number.isFinite(Date.parse(v.asOf))) { this.error.set('Temporary'); return; }
      this.stale.set(Date.now()-Date.parse(v.asOf) >= 300000);
      this.data.set(v);
    });
    timer(60000,60000).pipe(takeUntilDestroyed(destroy)).subscribe(()=>{
      const stamp = this.data()?.asOf;
      if (stamp && Date.now()-Date.parse(stamp) >= 300000) this.stale.set(true);
    });
  }

  apply(page=0) {
    const order = this.filter==='Incidents' || this.filter==='Unmatched' ? undefined : this.editedOrder;
    const target = this.router.createUrlTree([], {relativeTo:this.route,queryParams:{filter:this.filter,page,order}});
    if (this.router.serializeUrl(target)===this.router.url) this.reload.next();
    else void this.router.navigateByUrl(target);
  }

  heading(filter:string) {
    return this.t('Flow'+(filter==='Held'?'Reservations':filter==='Accounting'?'Decisions':filter));
  }

  status(row:WorkRow, filter:string) {
    const state = row.state;
    if (row.area==='returns') return this.t('R'+state);
    if (row.area==='cases') return this.t('Case'+state);
    if (row.area==='warehouse') return this.t(state==='Review'?'WReview':
      state==='Cancelled'?'CaseCancelled':'R'+state);
    if (row.area==='corrections') {
      if (filter==='Delivery') return this.t(state==='Sending'?'DSending':'DMail'+state);
      if (filter==='Pdf') return this.t(state==='Rendering'?'DRendering':'DPdf'+state);
      return this.t(state==='Ready'?'DReady':'F'+state);
    }
    if (row.area==='refunds') return this.t('Refund'+state);
    return this.t(state);
  }

  path(row:WorkRow) {
    const base='/admin/operations/'+row.area;
    return row.area==='orders' ? [base,row.orderId] : row.area==='inbox' ? [base,row.inboxId] : [base];
  }

  params(row:WorkRow) {
    return {...this.context, order:row.orderId, case:row.caseId};
  }
}
