import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { EvidenceRequest, ParcelEvidence, ShipmentDetail } from 'src/app/shared/models/shipments';
import { OperationsDisplay, OperationsTextPipe } from './operations-ui';

@Component({
  selector: 'app-parcel-delivery',
  imports: [FormsModule, MatButtonModule, OperationsTextPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './parcel-delivery.component.html',
  styleUrl: './parcel-delivery.component.scss',
})
export class ParcelDeliveryComponent extends OperationsDisplay {
  readonly parcel = input.required<ShipmentDetail>();
  readonly proof = input.required<ParcelEvidence>();
  readonly revision = input.required<number | undefined>();
  readonly enabled = input.required<boolean>();
  readonly locked = input.required<boolean>();
  readonly save = output<EvidenceRequest>();
  status: 'Verified' | 'Disputed' = 'Verified';
  source = '';
  occurred = '';
  reason = '';

  localTime(instant: string) {
    return new Date(instant).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'long' });
  }

  sourceText(source: string) {
    return ['CarrierProof', 'RecipientRecord', 'Investigation'].includes(source)
      ? this.t('RParcel' + source) : source;
  }

  valid() {
    return !!this.reason.trim() && this.reason.length <= 300 && (this.status === 'Disputed' ||
      (!!this.source && !!this.occurred && Number.isFinite(Date.parse(this.occurred))));
  }

  submit() {
    const expectedOrderRevision = this.revision();
    const parcel = this.parcel();
    const proof = this.proof();
    if (this.locked() || !this.enabled() || !proof.canRecord || parcel.id !== proof.shipmentId ||
        parcel.state !== 'Dispatched' || expectedOrderRevision == null || !this.valid()) return;
    this.save.emit({ kind: 'delivery-evidence', parcel: parcel.id, command: {
      commandId: crypto.randomUUID(), expectedOrderRevision, expectedShipmentRevision: parcel.revision,
      supersedesId: proof.history[0]?.id ?? null, status: this.status, reason: this.reason.trim(),
      source: this.status === 'Verified' ? this.source : 'Investigation',
      occurredAt: this.status === 'Verified' ? new Date(this.occurred).toISOString() : null,
    }});
  }
}
