import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { forkJoin } from 'rxjs';
import { Arrival, TaskTarget, WarehouseDetail, WarehouseRow, WarehouseService } from 'src/app/core/services/warehouse.service';
import { OperationsDisplay, OperationsNavComponent } from './operations-ui';
import { WarehouseFormComponent } from './warehouse-form.component';

@Component({
  standalone:true, imports:[RouterLink,OperationsNavComponent,WarehouseFormComponent,FormsModule,MatButtonModule],
  styleUrls:['../../../../shared/components/returns/returns.scss'], templateUrl:'./warehouse.component.html'
})
export class WarehouseComponent extends OperationsDisplay implements OnInit {
  private readonly api = inject(WarehouseService);
  private readonly destroy = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  readonly rows = signal<WarehouseRow[]>([]);
  readonly exceptions = signal<Arrival[]>([]);
  readonly detail = signal<WarehouseDetail|null>(null);
  readonly target = signal<TaskTarget|null>(null);
  readonly busy = signal(false);
  readonly failed = signal(false);
  readonly enabled = signal(false);
  readonly posting = signal(false);
  readonly match = signal<Arrival|null>(null);
  more = false;
  moreExceptions = false;
  workOnly = true;
  orderId?:number;

  ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    this.orderId = Number(q.get('order')) || undefined;
    this.workOnly = q.get('active') !== 'false';
    this.load(q.get('case'));
  }
  reload() {
    this.match.set(null);
    this.load(this.detail()?.id ?? this.route.snapshot.queryParamMap.get('case'));
  }
  load(id?:string|null, next=false, exceptions=false) {
    if (this.busy()) return;
    this.busy.set(true);
    this.failed.set(false);
    this.detail.set(null);
    const before = next ? this.rows().at(-1)?.cursor : undefined;
    const cursor = exceptions ? this.exceptions().at(-1)?.cursor : undefined;
    forkJoin({queue:this.api.queue(this.workOnly,this.orderId,before), custody:this.api.exceptions(cursor)})
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: ({queue,custody}) => {
          if (!exceptions) {
            this.rows.set(next ? [...this.rows(),...queue.cases] : queue.cases);
            this.more = queue.cases.length===40;
          }
          if (!next) {
            this.exceptions.set(exceptions ? [...this.exceptions(),...custody] : custody);
            this.moreExceptions = custody.length===40;
          }
          this.enabled.set(queue.enabled);
          this.posting.set(queue.postingEnabled);
          this.busy.set(false);
          if (id) this.open(id);
        }, error: () => { this.failed.set(true); this.busy.set(false); }
      });
  }
  open(id:string) {
    if (this.busy()) return;
    this.busy.set(true);
    this.failed.set(false);
    this.api.detail(id,this.orderId).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next:d=>{
        if (d.id!==id || this.orderId && this.orderId!==d.orderId) {
          this.failed.set(true); this.busy.set(false); return;
        }
        this.detail.set(d); this.busy.set(false);},
      error:()=>{this.failed.set(true); this.busy.set(false);}
    });
  }
  finish(saved:boolean) {
    this.target.set(null);
    if (!saved) return;
    this.match.set(null);
    this.load(this.detail()?.id);
  }
  label(kind:string) {
    return kind==='Cancellation' || kind==='Checkout' ? this.t('WCancellation') : this.t('R'+kind);
  }
}
