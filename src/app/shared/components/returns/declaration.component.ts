import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { Capacity, Intake, Receipt, uncertain, units, within } from 'src/app/core/services/returns.service';
import { ReturnDisplay } from './return-display';

@Component({
  selector:'app-declaration', standalone:true, imports:[FormsModule, MatButtonModule],
  styleUrls:['./returns.scss'], templateUrl:'./declaration.component.html'
})
export class DeclarationComponent extends ReturnDisplay {
  @Input() orderId?:number;
  @Input() staff = false;
  @Input() balances:Capacity[] = [];
  @Output() saved = new EventEmitter<void>();
  @Input() requireVerification = false;
  @Output() reviewed = new EventEmitter<Intake & {commandId:string}>();
  kind = 'Withdrawal';
  name = '';
  email = '';
  contract = '';
  statement = '';
  full = true;
  channel = 'Post';
  culture = this.api.language;
  received = '';
  declared = '';
  counts:Record<string,number|null> = {};
  readonly receipt = signal<Receipt|null>(null);
  readonly review = signal<(Intake & {commandId:string})|null>(null);

  prepare() {
    this.error.set('');
    const policy = this.api.policy();
    const items = units(this.balances, this.full
      ? Object.fromEntries(this.balances.map(l => [this.key(l),l.available])) : this.counts);
    const receivedAt = this.iso(this.received);
    if (!policy?.enabled || this.busy() || this.review() ||
        this.staff && !receivedAt || !this.full && !within(this.balances,this.counts) ||
        this.orderId && this.kind === 'Voluntary' && !items.length) {
      this.error.set('Invalid');
      return;
    }
    this.review.set({commandId:crypto.randomUUID(), kind:this.kind, culture:this.culture,
      name:this.name, email:this.email, contract:this.contract, statement:this.statement,
      full:this.full, items, confirmed:true, policyRevision:policy.revision,
      ...(this.staff ? {channel:this.channel, declaredAt:this.iso(this.declared), receivedAt} : {})});
  }

  another() {
    this.receipt.set(null);
    this.review.set(null);
    this.name = this.email = this.contract = this.statement = this.received = this.declared = '';
    this.counts = {};
    this.kind = 'Withdrawal';
    this.full = true;
  }

  async confirm() {
    const cmd = this.review();
    if (!cmd || this.busy() || this.receipt()) return;
    this.busy.set(true);
    // Keep an unverified activation time distinct from server receipt. No form text goes into storage.
    if (!this.staff) cmd.activatedAt ??= new Date().toISOString();
    if (this.requireVerification) {
      this.busy.set(false);
      this.reviewed.emit(cmd);
      return;
    }
    let slot = '';
    try {
      const data = JSON.stringify([this.staff,this.orderId,{...cmd,commandId:undefined,activatedAt:undefined}]);
      const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data));
      slot = 'ls-intake-' + Array.from(new Uint8Array(digest)).join('.');
      const prior = sessionStorage.getItem(slot);
      if (prior) {
        const {id,time} = JSON.parse(prior);
        if (typeof id==='string' && (this.staff || typeof time==='string')) {
          cmd.commandId = id;
          if (!this.staff) cmd.activatedAt = time;
        }
      }
      sessionStorage.setItem(slot, JSON.stringify({id:cmd.commandId,time:cmd.activatedAt}));
    } catch { /* Storage may be disabled. Keep the in-memory command. */ }
    if (this.destroy.destroyed) return;
    this.api.submit(cmd, this.orderId, this.staff).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: result => {
        try { if (slot) sessionStorage.removeItem(slot); } catch { /* Storage is optional. */ }
        this.receipt.set(result);
        this.busy.set(false);
        this.error.set('');
        this.saved.emit();
      },
      error: err => {
        this.busy.set(false);
        if (!uncertain(err)) {
          try { if (slot) sessionStorage.removeItem(slot); } catch { /* Storage is optional. */ }
        }
        this.error.set(uncertain(err) ? 'Uncertain' : err.status === 429 ? 'Limited' : 'Conflict');
      }
    });
  }
}
