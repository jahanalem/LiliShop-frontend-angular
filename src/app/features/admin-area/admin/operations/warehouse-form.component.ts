import { Component, EventEmitter, Input, Output, inject, signal, DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { TaskTarget, WarehouseService, WarehouseWrite } from 'src/app/core/services/warehouse.service';
import { uncertain } from 'src/app/core/services/returns.service';
import { OperationsDisplay } from './operations-ui';

@Component({
  selector:'app-warehouse-form', standalone:true, imports:[FormsModule,MatButtonModule],
  styleUrls:['../../../../shared/components/returns/returns.scss'], templateUrl:'./warehouse-form.component.html'
})
export class WarehouseFormComponent extends OperationsDisplay {
  @Input({required:true}) target!:TaskTarget;
  @Output() done = new EventEmitter<boolean>();
  private readonly api = inject(WarehouseService);
  private readonly destroy = inject(DestroyRef);
  readonly outcomes = ['Quarantine','Sellable','Damaged','WrongItem','Unidentified','Unsafe','ReturnToBuyer'];
  readonly busy = signal(false);
  readonly error = signal('');
  readonly pending = signal<WarehouseWrite|null>(null);
  key = '';
  quantity:number|null = null;
  productId?:number;
  variantId?:number;
  outcome = '';
  condition = '';
  location = '';
  evidence = '';
  reason = '';
  occurred = '';
  verified = false;

  get limit() {
    const x = this.target;
    return x.decision?.remaining ?? x.receipt?.unclassified ?? x.line?.available ?? 0;
  }
  private command():WarehouseWrite|null {
    const x = this.target;
    if (!this.reason.trim() || !this.verified) return null;
    const cmd:WarehouseWrite = {commandId:crypto.randomUUID(), reason:this.reason, verified:this.verified,
      expectedRevision:x.kind==='Retry' ? x.decision!.revision : x.detail?.revision ?? 0};
    if (x.kind==='Retry') return cmd;
    if (!this.key.trim() || !this.location.trim() || !this.evidence.trim() ||
        !Number.isSafeInteger(this.quantity) || !this.quantity || this.quantity < 1 ||
        !this.occurred || !Number.isFinite(Date.parse(this.occurred))) return null;
    const instant = new Date(this.occurred).toISOString();
    const identity = this.productId === x.line?.productId && this.variantId === x.line?.variantId;
    Object.assign(cmd, {caseId:x.detail?.id, caseItemId:x.line?.id, quantity:this.quantity,
      evidence:this.evidence, location:this.location, productId:this.productId, variantId:this.variantId});
    if (x.kind==='Receive') {
      if (!this.condition.trim() || x.exception && (!identity || this.quantity > Math.min(this.limit,x.exception.exceptional))) return null;
      return {...cmd,receiptKey:this.key,condition:this.condition,receivedAt:instant,exceptionOfId:x.exception?.id};
    }
    if (!x.line || !this.outcome || this.quantity > this.limit || this.outcome==='Sellable' && !identity) return null;
    return {...cmd,decisionKey:this.key,receiptId:x.receipt?.id ?? x.decision?.receiptId,
      reassessesId:x.decision?.id, custodyAt:instant, outcome:this.outcome, condition:this.outcome,
      productId:x.line.productId,variantId:x.line.variantId};
  }

  save() {
    if (this.busy()) return;
    const request = this.pending() ?? this.command();
    if (!request) { this.error.set('RInvalid'); return; }
    this.busy.set(true);
    this.api.write(this.target,request).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => { this.pending.set(null); this.busy.set(false); this.done.emit(true); },
      error: err => {
        this.busy.set(false);
        this.pending.set(uncertain(err) ? request : null);
        this.error.set(uncertain(err) ? 'RUncertain' : 'RConflict');
      }
    });
  }
}
