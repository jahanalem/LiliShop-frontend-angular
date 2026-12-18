import { ChangeDetectionStrategy, Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { BehaviorSubject, catchError, combineLatest, map, of, switchMap, tap } from 'rxjs';
import { OperationsService } from 'src/app/core/services/operations.service';
import { DISPATCH_STATES, DispatchPage, DispatchQuery } from 'src/app/shared/models/dispatch-queue';
import { OperationsBadgeComponent, OperationsDisplay, OperationsNavComponent, OperationsTextPipe } from './operations-ui';

@Component({
  selector: 'app-dispatch-queue',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, MatProgressSpinnerModule,
    MatSelectModule, OperationsBadgeComponent, OperationsNavComponent, OperationsTextPipe],
  templateUrl: './dispatch-queue.component.html',
  styleUrls: ['./operations.scss'],
})
export class DispatchQueueComponent extends OperationsDisplay implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly service = inject(OperationsService);
  private readonly destroy = inject(DestroyRef);
  private readonly reload = new BehaviorSubject(0);

  readonly states = DISPATCH_STATES;
  readonly page = signal<DispatchPage | null>(null);
  readonly loading = signal(true);
  readonly error = signal('');
  query: DispatchQuery = { search: '', state: '', direction: 'desc', after: null };
  searchInput = '';

  ngOnInit(): void {
    combineLatest([this.route.queryParamMap, this.reload]).pipe(
      map(([params]): DispatchQuery => ({
        search: params.get('search') ?? '',
        state: params.get('state') ?? '',
        direction: params.get('direction') ?? 'desc',
        after: params.has('after') ? Number(params.get('after')) : null,
      })),
      tap(query => {
        this.query = query;
        this.searchInput = query.search;
        this.loading.set(true);
        this.error.set('');
        this.page.set(null);
      }),
      switchMap(query => this.service.dispatch(query).pipe(
        map(page => ({ page, error: '' })),
        catchError(error => of({ page: null, error: this.failure(error.status) })),
      )),
      takeUntilDestroyed(this.destroy),
    ).subscribe(result => {
      this.page.set(result.page);
      this.error.set(result.error);
      this.loading.set(false);
    });
  }

  refresh(): void {
    this.reload.next(this.reload.value + 1);
  }

  filter(changes: Partial<DispatchQuery>): void {
    this.navigate({ ...this.query, search: this.searchInput.trim(), ...changes, after: null });
  }

  navigate(query: DispatchQuery): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: {
      search: query.search || null, state: query.state || null,
      direction: query.direction === 'desc' ? null : query.direction, after: query.after,
    } });
  }
}
