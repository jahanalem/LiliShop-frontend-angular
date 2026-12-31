import { ChangeDetectionStrategy, Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { Subscription } from 'rxjs';
import { AfterSalesService, CaseDetail, QueueItem, RetryRequest } from 'src/app/core/services/after-sales.service';
import { OperationsDisplay, OperationsNavComponent, OperationsTextPipe } from './operations-ui';

@Component({
  selector: 'app-case-queue',
  standalone: true,
  imports: [FormsModule, RouterLink, MatButtonModule, MatInputModule, MatFormFieldModule, OperationsNavComponent, OperationsTextPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./operations.scss'],
  styles: ['.case-row {display:flex;align-items:center;gap:1em;flex-wrap:wrap;padding-block:.5em;overflow-wrap:anywhere}'],
  template: `
    <app-ops-nav />
    <section class="panel">
      <h1>{{ 'CaseQueue' | opsText }}</h1>
      <label><input type="checkbox" [(ngModel)]="openOnly" (change)="load()" [disabled]="busy() || !!pending()"> {{ 'CaseOpenOnly' | opsText }}</label>
      <button mat-stroked-button (click)="load()" [disabled]="busy() || !!pending()">{{ 'Refresh' | opsText }}</button>
      @if (error()) { <p role="alert">{{ error() | opsText }}</p> }
      @if (detail(); as d) {
        <button mat-button routerLink="." [queryParams]="{open:openOnly}" [disabled]="busy() || !!pending()">{{'RBack' | opsText}}</button>
        <article class="panel">
          <h2>{{ ('Case' + d.case.state) | opsText }}</h2>
          <bdi>{{ d.case.id }}</bdi>
          @if (d.case.orderId) { <a [routerLink]="['/admin/operations/orders', d.case.orderId]">{{ 'Order' | opsText }} #{{ d.case.orderId }}</a> }
          @if (d.case.remedy === 'Outstanding') { <p>{{ 'RefundCaseNote' | opsText }}</p>
            @if (d.case.orderId) {
              <a mat-stroked-button routerLink="/admin/operations/finance" [queryParams]="{order:d.case.orderId,case:d.case.id}" queryParamsHandling="merge">{{ 'FTitle' | opsText }}</a>
              <a mat-stroked-button routerLink="/admin/operations/refunds" [queryParams]="{order:d.case.orderId}">{{ 'RefundTitle' | opsText }}</a>
            }
            @if (d.case.state==='Cancelled') {
              <a mat-stroked-button routerLink="/admin/operations/warehouse" [queryParams]="{case:d.case.id,order:d.case.orderId}">{{ 'WWarehouse' | opsText }}</a>
            } }
          @if (d.case.state === 'Pending' || d.case.state === 'Review') {
            <p>{{ 'CaseAttempts' | opsText }} {{ d.attempts }} · {{ time(d.nextAttemptAt) }} UTC</p>
            <mat-form-field appearance="outline">
              <mat-label>{{ 'OperatorReason' | opsText }}</mat-label>
              <input matInput maxlength="300" required [(ngModel)]="reason" [disabled]="busy() || !!pending()">
            </mat-form-field>
            <button mat-flat-button [disabled]="busy() || !reason.trim()" (click)="retry(d)">{{ 'CaseRetry' | opsText }}</button>
          }
          @for (event of d.events; track event.id) {
            <div class="case-row">
              <bdi>{{ time(event.recordedAt) }} UTC</bdi>
              <span>{{ 'Actor' | opsText }} #{{ event.actorId }}</span>
              <bdi>{{ event.action }}</bdi><bdi>{{ event.reason }}</bdi>
            </div>
          }
        </article>
      }
      @for (row of rows(); track row.id) {
        <div class="case-row">
          <button mat-stroked-button routerLink="." [queryParams]="{case:row.id,order:row.orderId,open:openOnly}" queryParamsHandling="merge" [disabled]="busy() || !!pending()">{{ ('Case' + row.state) | opsText }}</button>
          <bdi>{{ row.id }}</bdi>
          @if (row.orderId) { <span>{{ 'Order' | opsText }} #{{ row.orderId }}</span> }
          <bdi>{{ time(row.receivedAt) }} UTC</bdi>
          @if (row.remedy === 'Outstanding') { <strong>{{ 'RefundCaseNote' | opsText }}</strong> }
        </div>
      } @empty { @if (!detail() && !busy() && !error()) { <p>{{ 'CaseEmpty' | opsText }}</p> } }
      @if (more()) {
        <button mat-button [disabled]="busy() || !!pending()" (click)="load(rows().at(-1)?.cursor)">{{ 'CaseMore' | opsText }}</button>
      }
    </section>`
})
export class CaseQueueComponent extends OperationsDisplay implements OnInit, OnDestroy {
  private api = inject(AfterSalesService);
  private request?: Subscription;
  readonly rows = signal<QueueItem[]>([]);
  readonly detail = signal<CaseDetail | null>(null);
  readonly pending = signal<RetryRequest | null>(null);
  readonly busy = signal(false);
  readonly more = signal(false);
  readonly error = signal('');
  openOnly = true;
  reason = '';
  private readonly route = inject(ActivatedRoute);
  ngOnInit() {
    const id = this.route.snapshot.queryParamMap.get('case');
    this.openOnly = this.route.snapshot.queryParamMap.get('open') !== 'false';
    if (id) this.select(id); else this.load();
  }
  ngOnDestroy() { this.request?.unsubscribe(); }
  load(before?: number) {
    this.error.set('');
    this.busy.set(true);
    if (!before) { this.rows.set([]); this.detail.set(null); }
    this.request = this.api.page(this.openOnly, before).subscribe({
      next: rows => { this.rows.update(all => [...all, ...rows]); this.more.set(rows.length === 40); this.busy.set(false); },
      error: () => { this.error.set('CaseUnavailable'); this.busy.set(false); },
    });
  }
  select(id: string) {
    this.busy.set(true);
    this.reason = '';
    this.error.set('');
    this.detail.set(null);
    this.request = this.api.detail(id,Number(this.route.snapshot.queryParamMap.get('order')) || undefined).subscribe({
      next: detail => {
        const order = this.route.snapshot.queryParamMap.get('order');
        if (detail.case.id !== id || order && detail.case.orderId !== Number(order)) {
          this.error.set('CaseUnavailable'); this.busy.set(false); return;
        }
        this.detail.set(detail); this.busy.set(false); },
      error: () => { this.error.set('CaseUnavailable'); this.busy.set(false); },
    });
  }
  retry(detail: CaseDetail) {
    if (this.busy() || !this.reason.trim()) return;
    this.busy.set(true);
    const cmd = this.pending() ?? { commandId: crypto.randomUUID(), reason: this.reason.trim(), expectedRevision: detail.case.revision };
    this.request = this.api.retry(detail.case.id, cmd).subscribe({
      next: () => { this.pending.set(null); this.load(); },
      error: e => {
        this.busy.set(false);
        const unknown = !e.status || e.status === 408 || e.status >= 500;
        this.pending.set(unknown ? cmd : null);
        this.error.set(unknown ? 'CaseUncertain' : 'CaseChanged');
      },
    });
  }
}
