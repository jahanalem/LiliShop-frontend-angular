import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { Capacity, ReturnCase, ReturnWrite } from 'src/app/core/services/returns.service';
import { CaseWriter } from './return-display';

@Component({
  selector:'app-return-detail', standalone:true, imports:[FormsModule, MatButtonModule],
  styleUrls:['./returns.scss'], templateUrl:'./return-detail.component.html'
})
export class ReturnDetailComponent extends CaseWriter {
  @Input({required:true}) detail!:ReturnCase;
  @Input() staff = false;
  @Input() balances:Capacity[] = [];
  @Output() saved = new EventEmitter<void>();
  @Input() requireVerification = false;
  @Output() reviewed = new EventEmitter<ReturnWrite>();
  kind = 'Sending';
  status = 'Reported';
  occurred = '';
  source = '';
  receiptSource = '';
  reference = '';
  parcel = '';
  get shipments() { return Array.from(new Set(this.balances.map(l=>l.shipmentId))); }

  save() {
    const occurredAt = this.iso(this.occurred);
    const shipmentId = this.kind==='Delivery' ? this.parcel : undefined;
    const source = this.staff && this.kind==='Delivery' && this.status==='Verified' ? this.receiptSource : this.source;
    if (!occurredAt && this.status==='Verified' || !this.reference.trim() || !source.trim() || shipmentId === '') {
      this.error.set('Invalid');
      return;
    }
    const last = this.detail.evidence.find(f => f.kind === this.kind && f.status !== 'Superseded' &&
      (f.shipmentId ?? undefined) === shipmentId);
    const request = {expectedRevision:this.detail.revision,
      kind:this.kind, status:this.status, occurredAt, shipmentId, source,
      reference:this.reference, supersedesId:last?.id};
    if (this.requireVerification) this.reviewed.emit({...request, commandId:crypto.randomUUID()});
    else this.submit(this.detail.id, 'evidence', request, this.staff, () => this.saved.emit());
  }
}
