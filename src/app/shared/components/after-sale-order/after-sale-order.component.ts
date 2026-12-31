import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, Input, OnChanges, OnDestroy, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Subscription } from 'rxjs';
import { AfterSalesService, CancelRequest, OrderCases } from 'src/app/core/services/after-sales.service';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { operationsText } from 'src/app/core/i18n/operations-text';

@Component({
  selector: 'app-after-sale-order',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, FormsModule, MatButtonModule, MatCardModule, MatFormFieldModule, MatInputModule],
  template: `
    <mat-card>
      <mat-card-content>
        <div class="heading">
          <h3>{{ t('CaseOrder') }}</h3>
          @if (!projection) {
            <button mat-stroked-button type="button" [disabled]="busy() || !!retry()" (click)="load()">{{ t('Refresh') }}</button>
          }
        </div>
        @if (error()) { <p role="alert">{{ t(error()) }}</p> }
        @if (retry()) {
          <button mat-flat-button type="button" [disabled]="busy()" (click)="submit()">{{ t('CaseRetry') }}</button>
        }
        @if (data(); as d) {
          @for (line of d.lines; track line.orderItemId) {
            <div class="line">
              <div><strong><bdi>{{ line.name }}</bdi> · #{{ line.orderItemId }}</strong>
                <div>{{ t('CaseBought') }} {{ line.purchased }} · {{ t('CaseDispatched') }} {{ line.dispatched }}
                  · {{ t('CaseHeld') }} {{ line.pending }} · {{ t('CaseCancelled') }} {{ line.cancelled }}</div>
              </div>
              @if (d.canCancel && line.available > 0) {
                <mat-form-field appearance="outline">
                  <mat-label>{{ t('CaseQuantity') }}</mat-label>
                  <input matInput type="number" step="1" min="0" [max]="line.available" [disabled]="locked()"
                         [(ngModel)]="units[line.orderItemId]" [attr.aria-label]="t('CaseQuantity') + ' ' + line.name">
                  <mat-hint>{{ t('CaseLimit') }} {{ line.available }}</mat-hint>
                </mat-form-field>
              }
            </div>
          }
          @if (d.canCancel) {
            <mat-form-field appearance="outline">
              <mat-label>{{ t('CaseReason') }}</mat-label>
              <input matInput required maxlength="300" [(ngModel)]="reason" [disabled]="locked()">
            </mat-form-field>
            <label><input type="checkbox" [(ngModel)]="confirmed" [disabled]="locked()"> {{ t('CaseConfirm') }}</label>
            <button type="button" mat-flat-button (click)="submit()" [disabled]="!valid() || locked()">{{ t('CaseSubmit') }}</button>
          }
          @for (item of d.cases; track item.id) {
            <article aria-live="polite">
              <strong>{{ t('Case' + item.state) }}</strong> · {{ item.receivedAt | date:'medium' }}
              <div><bdi>{{ item.id }}</bdi></div>
              @for (line of item.items; track line.orderItemId) {
                <span>#{{ line.orderItemId }} × {{ line.quantity }} @if (line.released) { · {{ t('CaseNotStopped') }} {{ line.released }} }</span>
              }
              @if (item.remedy === 'Outstanding') { <p>{{ t('RefundCaseNote') }}</p> }
              @if (item.messages.length > 1) {
                <details><summary>{{ t('CaseUpdates') }}</summary>
                  @for (m of item.messages; track $index) { <p>{{ m.publishedAt | date:'medium' }} · {{ t('Case' + m.kind) }}</p> }
                </details>
              }
            </article>
          }
        }
      </mat-card-content>
    </mat-card>`,
  styles: `
    :host {display:block;margin-block:1rem}
    .heading,.line {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.7rem}
    .line,article {padding-block:1rem;border-block-start:1px solid var(--mat-sys-outline-variant,#ddd)}
    mat-form-field,label {display:block;margin-block:.6rem} .line mat-form-field {width:12rem}
    article {overflow-wrap:anywhere;margin-block-start:.8rem} span {margin-inline-end:1em}
  `
})
export class AfterSaleOrderComponent implements OnChanges, OnDestroy {
  @Input({required:true}) orderId!: number;
  @Input() admin = false;
  @Input() projection?: OrderCases;
  readonly reviewed = output<CancelRequest>();
  readonly changed = output<void>();
  private readonly api = inject(AfterSalesService);
  private readonly i18n = inject(TranslationService);
  private request?: Subscription;
  readonly data = signal<OrderCases | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly retry = signal<CancelRequest | null>(null);
  units: Record<number, number | null> = {};
  reason = '';
  confirmed = false;
  t(key: string) { return operationsText(this.i18n, key); }
  ngOnChanges() { this.request?.unsubscribe(); this.retry.set(null); this.load(); }
  ngOnDestroy() { this.request?.unsubscribe(); }
  locked() { return this.busy() || !!this.retry(); }
  load(message = '') {
    this.data.set(null);
    this.units = {};
    this.confirmed = false;
    this.reason = '';
    this.error.set(message);
    if (this.projection) { this.data.set(this.projection); return; }
    this.busy.set(true);
    this.request = this.api.read(this.orderId, this.admin).subscribe({
      next: data => { this.data.set(data); this.busy.set(false); },
      error: () => { this.busy.set(false); this.error.set('CaseUnavailable'); },
    });
  }
  valid() {
    const d = this.data();
    return !!d?.canCancel && this.confirmed && !!this.reason.trim() && this.reason.length <= 300 &&
      d.lines.some(l => (this.units[l.orderItemId] ?? 0) > 0) &&
      d.lines.every(l => {
        const q = this.units[l.orderItemId] ?? 0;
        return Number.isSafeInteger(q) && q >= 0 && q <= l.available;
      });
  }
  submit() {
    const d = this.data();
    if (!d || this.busy() || (!this.retry() && !this.valid())) return;
    const cmd = this.retry() ?? {
      commandId: crypto.randomUUID(), reason: this.reason.trim(), expectedOrderRevision: d.orderRevision,
      items: d.lines.filter(l => this.units[l.orderItemId]).map(l => ({ orderItemId: l.orderItemId, quantity: this.units[l.orderItemId]! })),
    };
    this.busy.set(true);
    if (this.projection) { this.busy.set(false); this.reviewed.emit(cmd); return; }
    this.request = this.api.cancel(this.orderId, this.admin, cmd).subscribe({
      next: () => { this.retry.set(null); this.load(); this.changed.emit(); },
      error: e => {
        this.busy.set(false);
        if (!e.status || e.status >= 500 || e.status === 408) {
          this.retry.set(cmd);
          this.error.set('CaseUncertain');
        } else {
          this.retry.set(null);
          this.load('CaseChanged');
        }
      },
    });
  }
}
