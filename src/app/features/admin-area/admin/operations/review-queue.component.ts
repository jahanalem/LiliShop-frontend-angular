import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { Subscription } from 'rxjs';
import { QueueItem, ReviewQueue, ReviewsService, concerns, reviewFailure } from 'src/app/core/services/reviews.service';
import { OperationsNavComponent, OperationsDisplay } from './operations-ui';

@Component({
  standalone:true, imports:[OperationsNavComponent,FormsModule,MatButtonModule],
  changeDetection:ChangeDetectionStrategy.OnPush,
  templateUrl:'./review-queue.component.html', styleUrl:'../../../../shared/components/workflow/workflow.scss',
  styles:[`
    article { border-inline-start: .25rem solid currentColor; padding: 1.25rem; margin-block: 1rem; overflow-wrap: anywhere; }
    blockquote { white-space: pre-wrap; margin: .75rem 0; }
    select { padding: .6rem; max-width: 100%; }
    button { margin: .25rem; }
    details { margin-block: 1rem; }
  `]
})
export class ReviewQueueComponent extends OperationsDisplay {
  private readonly api = inject(ReviewsService);
  private work?:Subscription;
  readonly data = signal<ReviewQueue|null>(null);
  readonly busy = signal(false);
  readonly message = signal('');
  readonly concerns = concerns;
  filter = 'pending';
  page = 1;

  constructor() {
    super();
    inject(DestroyRef).onDestroy(() => this.work?.unsubscribe());
    this.load();
  }

  label(key:string) { return this.t('Review'+key); }

  load(page = 1, feedback = '') {
    this.work?.unsubscribe();
    this.page = page;
    this.busy.set(true);
    this.message.set(feedback);
    this.data.set(null);
    this.work = this.api.queue(this.filter,page).subscribe({
      next: rows => { this.data.set(rows); this.busy.set(false); },
      error: () => { this.message.set('Error'); this.busy.set(false); }
    });
  }

  decide(item:QueueItem,action:string,reason = 'Compliant') {
    if (this.busy() || !this.data()?.enabled || !reason) return;
    this.busy.set(true);
    this.work = this.api.decide(item,action,reason).subscribe({
      next: () => this.load(this.page,'Recorded'),
      error: error => this.load(this.page,reviewFailure(error))
    });
  }
}
