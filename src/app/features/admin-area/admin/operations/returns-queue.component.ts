import { Component, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { map, of, switchMap } from 'rxjs';
import { CaseRow, Capacity, ReturnCase, units, within } from 'src/app/core/services/returns.service';
import { CaseWriter } from 'src/app/shared/components/returns/return-display';
import { DeclarationComponent } from 'src/app/shared/components/returns/declaration.component';
import { ReturnDetailComponent } from 'src/app/shared/components/returns/return-detail.component';
import { OperationsNavComponent } from './operations-ui';

@Component({
  standalone:true, imports:[RouterLink,OperationsNavComponent, DeclarationComponent, ReturnDetailComponent, FormsModule, MatButtonModule],
  styleUrls:['../../../../shared/components/returns/returns.scss'], templateUrl:'./returns-queue.component.html'
})
export class ReturnsQueueComponent extends CaseWriter implements OnInit {
  readonly kinds = ['Withdrawal','Voluntary','Defect','WrongDelivery'];
  readonly states = ['Unmatched','Submitted','Requested','Escalated','Accepted','Partial','Declined','Released','NoReturn'];
  readonly rows = signal<CaseRow[]>([]);
  readonly selected = signal<ReturnCase|null>(null);
  readonly more = signal(false);
  balances:Capacity[] = [];
  kind = '';
  state = '';
  urgent = false;
  action = '';
  classification = '';
  verified = false;
  reason = '';
  instructions = '';
  review = '';
  orderId?:number;
  messageId = '';
  counts:Record<string,number|null> = {};
  private readonly route = inject(ActivatedRoute);
  ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    this.kind = q.get('kind') ?? '';
    this.state = q.get('state') ?? '';
    this.urgent = q.get('urgent') === 'true';
    const id = q.get('case');
    if (id) this.open(id); else this.load();
  }

  load(before?:number) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.selected.set(null);
    if (!before) this.rows.set([]);
    this.api.queue(this.kind,this.state,this.urgent,before).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: rows => { this.rows.update(all=>[...all,...rows]); this.more.set(rows.length === 40); this.busy.set(false); },
      error: () => { this.busy.set(false); this.error.set('Unavailable'); }
    });
  }

  open(id:string) {
    this.busy.set(true);
    this.selected.set(null);
    this.error.set('');
    this.api.detail(id,Number(this.route.snapshot.queryParamMap.get('order')) || undefined).pipe(switchMap(c => c.orderId
      ? this.api.order(c.orderId,true).pipe(map(o=>({c, balances:o.balances}))) : of({c, balances:[]})),
      takeUntilDestroyed(this.destroy)).subscribe({
      next: ({c,balances}) => {
        const order = this.route.snapshot.queryParamMap.get('order');
        if (c.id !== id || order && c.orderId !== Number(order)) {
          this.busy.set(false); this.error.set('Unavailable'); return;
        }
        this.balances = balances;
        this.classification = c.route;
        this.orderId = c.orderId;
        this.reset();
        this.selected.set(c);
        this.busy.set(false);
      },
      error: () => { this.busy.set(false); this.error.set('Unavailable'); }
    });
  }

  reset() {
    this.action = this.messageId = this.instructions = this.reason = this.review = '';
    this.counts = {};
    this.verified = false;
  }

  actions(c:ReturnCase) {
    const actions = ['Escalate'];
    if (!['Declined','Released'].includes(c.state)) actions.push('Classify');
    if (!c.orderId) actions.push('Match');
    else if (!['Declined','Released','NoReturn'].includes(c.state)) {
      actions.push('Instructions');
      if (['Escalated','Submitted','Requested'].includes(c.state)) {
        actions.push('Allocate','NoReturn');
        if (c.items.length) actions.push('Assess','Release');
        if (c.kind==='Voluntary' && c.route==='Voluntary') actions.push('Decline');
      }
    }
    if (this.unresolved(c).length) actions.push('ConfirmedUnsent','ConfirmedAccepted');
    return actions;
  }

  unresolved(c:ReturnCase) { return c.notices.filter(m=>['UnknownDelivery','Review'].includes(m.state)); }
  get resolving() { return this.action.startsWith('Confirmed'); }
  get notifying() { return ['Assess','Release','Decline','NoReturn','Instructions'].includes(this.action); }
  get picking() { return ['Allocate','Assess'].includes(this.action); }
  lines(c:ReturnCase):Capacity[] {
    if (this.action === 'Allocate') return this.balances.filter(b=>b.available && !c.items.some(i=>this.key(i)===this.key(b)));
    return c.items.map(i=>({...i, available:i.requested, dispatched:i.requested,
        name:this.balances.find(b=>this.key(b)===this.key(i))?.name ?? ''}));
  }

  apply(c:ReturnCase) {
    const msg = this.unresolved(c).find(m=>m.id===this.messageId);
    const lines = this.lines(c);
    const items = units(lines,this.counts);
    if (!this.action || !this.reason.trim() || (!['Escalate','Instructions'].includes(this.action) && !this.verified)
        || this.resolving && !msg || this.notifying && !this.instructions.trim()
        || this.picking && (!items.length || !within(lines,this.counts)) || this.action==='Match' && !this.orderId) {
      this.error.set('Invalid');
      return;
    }
    this.submit(this.resolving ? msg!.id : c.id,this.resolving ? 'resolve' : 'decision',{
      expectedRevision:this.resolving ? msg!.revision : c.revision,
      action:this.action, reason:this.reason, verified:this.verified,
      ...(this.action==='Match' && {orderId:this.orderId}),
      ...(this.action==='Classify' && {classification:this.classification}),
      ...(this.picking && {items}), ...(this.notifying && {instructions:this.instructions}),
      ...(this.action==='Escalate' && {reviewAt:this.iso(this.review)})
    },true,()=>this.open(c.id));
  }
}
