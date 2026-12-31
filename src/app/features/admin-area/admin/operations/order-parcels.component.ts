import { ChangeDetectionStrategy, Component, inject, Input, OnChanges, OnDestroy, output, signal } from '@angular/core';
import { ParcelDeliveryComponent } from './parcel-delivery.component';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Subscription } from 'rxjs';
import { OperationsService } from 'src/app/core/services/operations.service';
import { ParcelRequest, ShipmentDetail, ShipmentPlan } from 'src/app/shared/models/shipments';
import { OperationsBadgeComponent, OperationsDisplay, OperationsIdComponent, OperationsTextPipe } from './operations-ui';

@Component({
  selector: 'app-order-parcels',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ParcelDeliveryComponent, FormsModule, MatButtonModule, MatFormFieldModule, MatInputModule, OperationsBadgeComponent,
    OperationsIdComponent, OperationsTextPipe],
  templateUrl: './order-parcels.component.html',
  styleUrls: ['./operations.scss', './order-parcels.component.scss'],
})
export class OrderParcelsComponent extends OperationsDisplay implements OnChanges, OnDestroy {
  @Input({ required: true }) orderId!: number;
  readonly changed = output<void>();
  private readonly service = inject(OperationsService);
  private request?: Subscription;
  readonly plan = signal<ShipmentPlan | null>(null);
  readonly busy = signal(false);
  readonly message = signal('');
  readonly error = signal('');
  readonly voiding = signal<string | null>(null);
  readonly retry = signal<ParcelRequest | null>(null);
  readonly packing = signal<string | null>(null);
  readonly handover = signal<string | null>(null);
  custody: 'begin-handover' | 'abort-handover' | 'unpack-void' | null = null;
  carrier = '';
  trackingNumber = '';
  confirmed = false;
  weight: number | null = null;
  packaging = '';
  quantities: Record<number, number | null> = {};
  reason = '';

  ngOnChanges(): void {
    this.request?.unsubscribe();
    this.busy.set(false);
    this.load();
  }

  ngOnDestroy(): void {
    this.request?.unsubscribe();
  }

  load(message = ''): void {
    if (this.busy()) return;
    this.plan.set(null);
    this.resetForm();
    this.message.set(message);
    this.busy.set(true);
    this.request = this.service.shipments(this.orderId).subscribe({
      next: plan => {
        if (plan.orderId === this.orderId) this.plan.set(plan);
        else this.error.set('Temporary');
        this.busy.set(false);
      },
      error: error => {
        this.error.set(this.failure(error.status));
        this.busy.set(false);
      },
    });
  }

  resetForm(parcel: string | null = null): void {
    this.reason = '';
    this.quantities = {};
    this.voiding.set(parcel);
    this.packing.set(null);
    this.handover.set(null);
    this.custody = null;
    this.carrier = '';
    this.trackingNumber = '';
    this.confirmed = false;
    this.weight = null;
    this.packaging = '';
    this.retry.set(null);
    this.error.set('');
    this.message.set('');
  }

  hasDraft(plan: ShipmentPlan): boolean {
    return plan.parcels.some(parcel => parcel.state === 'Draft');
  }

  canCreate(plan: ShipmentPlan): boolean {
    return !plan.blockReason && plan.lines.some(line => line.available > 0);
  }

  createRemaining(): void {
    const plan = this.plan();
    if (!plan || !this.canCreate(plan) || plan.packingBlockReason || this.busy() || this.retry()) return;
    this.send({ kind: 'remaining', command: { commandId: crypto.randomUUID(), expectedRevision: plan.revision } });
  }

  startPacking(id: string): void {
    this.resetForm();
    this.packing.set(id);
  }

  validWeight(plan: ShipmentPlan): boolean {
    return this.weight != null && Number.isSafeInteger(this.weight) && this.weight > 0
      && this.weight <= (plan.maxPackedWeightGrams ?? 2147483647);
  }

  confirmPacking(): void {
    const plan = this.plan();
    const parcel = this.packing();
    if (!plan || !parcel || plan.blockReason || plan.packingBlockReason || this.busy() || this.retry()
        || !this.validWeight(plan) || this.packaging.trim().length > 120
        || !plan.parcels.some(p => p.id === parcel && p.state === 'Draft')) return;
    this.send({ kind: 'pack', parcel, command: {
      commandId: crypto.randomUUID(), expectedRevision: plan.revision,
      packedWeightGrams: this.weight!, packaging: this.packaging.trim() || null,
    } });
  }

  startCustody(id: string, action: 'begin-handover' | 'abort-handover' | 'unpack-void'): void {
    this.startHandover(id);
    this.custody = action;
  }

  saveCustody(): void {
    const plan = this.plan();
    const parcel = plan?.parcels.find(p => p.id === this.handover());
    if (!plan?.fenced || !parcel || !this.custody || this.busy() || this.retry() || !this.confirmed || !this.reason.trim()) return;
    this.send({ kind: this.custody, parcel: parcel.id, command: {
      commandId: crypto.randomUUID(), expectedRevision: plan.revision, reason: this.reason.trim(),
      token: parcel.handoverToken ?? undefined, custodyVerified: true,
    } });
  }

  startHandover(id: string): void {
    this.resetForm();
    this.handover.set(id);
  }

  canRecord(plan: ShipmentPlan, parcel: ShipmentDetail): boolean {
    if (parcel.state === 'Packed') return plan.fenced ? !!parcel.handoverToken : !plan.blockReason && !!plan.shipping?.awaitingHandover;
    return parcel.state === 'Dispatched' && !plan.history.some(entry =>
      entry.shipmentId === parcel.id && entry.action === 'DispatchIssue');
  }

  validHandover(parcel: ShipmentDetail): boolean {
    if (parcel.state === 'Dispatched') return !!this.reason.trim() && this.reason.length <= 300;
    return this.confirmed && (!parcel.handoverToken || !!this.reason.trim()) && !!this.carrier.trim() && this.carrier.length <= 100 && this.trackingNumber.length <= 120;
  }

  saveHandover(): void {
    const plan = this.plan();
    const parcel = plan?.parcels.find(p => p.id === this.handover());
    if (!plan || !parcel || this.busy() || this.retry()
        || !this.canRecord(plan, parcel) || !this.validHandover(parcel)) return;
    const identity = { commandId: crypto.randomUUID(), expectedRevision: plan.revision };
    if (parcel.state === 'Dispatched') {
      this.send({ kind: 'dispatch-issue', parcel: parcel.id, command: { ...identity, reason: this.reason.trim() } });
    } else {
      this.send({ kind: 'dispatch', parcel: parcel.id, command: {
        ...identity, carrier: this.carrier.trim(), trackingNumber: this.trackingNumber.trim() || null,
        handoverConfirmed: this.confirmed,
        ...(parcel.handoverToken ? { token: parcel.handoverToken, reconciliation: this.reason.trim() } : {}),
      } });
    }
  }

  canSubmit(): boolean {
    const plan = this.plan();
    const reason = this.reason.trim();
    if (!plan || plan.blockReason || this.busy() || this.retry() || !reason || reason.length > 300) return false;
    if (this.voiding()) return plan.parcels.some(p => p.id === this.voiding() && p.state === 'Draft');

    let selected = false;
    for (const line of plan.lines) {
      const quantity = this.quantities[line.orderItemId];
      if (quantity == null) continue;
      if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > line.available) return false;
      selected = true;
    }
    return selected;
  }

  submit(): void {
    const plan = this.plan();
    if (!plan || !this.canSubmit()) return;
    const items = plan.lines.flatMap(line => {
      const quantity = this.quantities[line.orderItemId];
      return quantity == null ? [] : [{ orderItemId: line.orderItemId, quantity }];
    });
    this.send({ kind: 'manual', parcel: this.voiding(), command: {
      commandId: crypto.randomUUID(),
      expectedRevision: plan.revision,
      reason: this.reason.trim(),
      items: this.voiding() ? [] : items,
    } });
  }

  evidence(id: string) {
    return this.plan()?.deliveries?.find(item => item.shipmentId === id);
  }

  record(command: Extract<ParcelRequest, { kind: 'delivery-evidence' }>) {
    const plan = this.plan();
    if (this.busy() || this.retry() || !plan?.deliveryEvidenceEnabled || !this.evidence(command.parcel)?.canRecord ||
        command.command.expectedOrderRevision !== plan.orderRevision) return;
    this.send(command);
  }

  retryCommand(): void {
    const command = this.retry();
    if (command && !this.busy()) this.send(command);
  }

  private send(command: ParcelRequest): void {
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    const current = this.plan();
    if (current?.fenced && command.command.expectedOrderRevision == null) {
      command.command.expectedOrderRevision = current.orderRevision;
    }
    this.request = this.service.changeShipment(this.orderId, command).subscribe({
      next: result => {
        this.changed.emit();
        this.busy.set(false);
        // Always reload the fence. A replayed begin receipt may refer to a now closed handover.
        this.load(command.kind === 'delivery-evidence' ? 'RParcelSaved' : command.kind === 'begin-handover' ? 'CustodyReload' :
          'action' in result ? 'Parcel' + result.action : 'CustodyAborted');
      },
      error: error => {
        this.busy.set(false);
        if (error.status === 422) {
          this.retry.set(null);
          const invalid = { 'delivery-evidence': 'RParcelInvalid', 'begin-handover': 'CustodyInvalid', 'abort-handover': 'CustodyInvalid',
            'unpack-void': 'CustodyInvalid', manual: 'ParcelInvalid', remaining: 'ParcelInvalid', pack: 'PackingInvalid',
            dispatch: 'DispatchInvalid', 'dispatch-issue': 'IssueInvalid' };
          this.error.set(invalid[command.kind]);
        } else if (error.status === 409 || error.status === 404) {
          this.load(command.kind !== 'delivery-evidence' ? 'ParcelConflict' :
            error.error?.code === 'delivery_evidence_disabled' ? 'RParcelPaused' : 'RParcelConflict');
        } else if (error.status === 0 || error.status >= 500 || error.status === 408) {
          // A lost response can follow a committed action. Only replay this exact command.
          this.retry.set(command);
          this.error.set('ParcelUncertain');
        } else {
          this.retry.set(null);
          this.error.set(error.status === 401 || error.status === 403 ? 'Forbidden' : 'ActionFailed');
        }
      },
    });
  }
}
