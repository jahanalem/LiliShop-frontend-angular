import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { Observable, Subscription, forkJoin, map, of } from 'rxjs';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { AccountService } from 'src/app/core/services/account.service';
import { LanguageService } from 'src/app/core/services/language.service';
import { Eligibility, ReviewCard, ReviewPage, ReviewsService, concerns, reviewFailure } from 'src/app/core/services/reviews.service';

@Component({
  selector:'app-product-reviews', standalone:true, imports:[FormsModule,MatButtonModule],
  changeDetection:ChangeDetectionStrategy.OnPush,
  templateUrl:'./product-reviews.component.html', styleUrl:'./product-reviews.component.scss'
})
export class ProductReviewsComponent {
  readonly product = input.required<number>();
  readonly user = toSignal(inject(AccountService).currentUser$.pipe(map(u => u?.id ?? 0)),{initialValue:0});
  private readonly api = inject(ReviewsService);
  private readonly translations = inject(TranslationService);
  private readonly language = inject(LanguageService);
  private readonly feedback = viewChild<ElementRef<HTMLElement>>('feedback');
  readonly data = signal<ReviewPage|null>(null);
  readonly eligibility = signal<Eligibility|null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly concerns = concerns;
  readonly stars = [1,2,3,4,5];
  page = 1;
  sort = 'recent';
  rating = 0;
  score = 0;
  title = '';
  body = '';
  writing = false;
  reporting = '';
  reason = '';
  private read?:Subscription;
  private write?:Subscription;

  constructor() {
    effect(() => {
      const product = this.product(), account = this.user();
      untracked(() => {
        this.write?.unsubscribe();
        this.saving.set(false);
        this.notice.set('');
        this.data.set(null);
        this.eligibility.set(null);
        this.rating = 0;
        this.sort = 'recent';
        this.title = this.body = '';
        this.score = 0;
        this.refresh(1, product, account);
      });
    });
    inject(DestroyRef).onDestroy(() => { this.read?.unsubscribe(); this.write?.unsubscribe(); });
  }

  t(key:string) { return operationsText(this.translations,'Review'+key); }
  average(n:number) { return n.toLocaleString(this.language.currentCode(),{maximumFractionDigits:1,minimumFractionDigits:1}); }
  date(at:string) { return new Date(at).toLocaleDateString(this.language.currentCode()); }

  refresh(page = 1, product = this.product(), account = this.user()) {
    this.read?.unsubscribe();
    this.error.set('');
    this.loading.set(true);
    this.writing = false;
    this.reporting = '';
    this.page = page;
    this.read = forkJoin({
      data:this.api.page(product,page,this.sort,this.rating),
      eligibility:account ? this.api.eligibility(product) : of(null)
    }).subscribe({
      next: result => {
        this.data.set(result.data);
        this.eligibility.set(result.eligibility);
        this.loading.set(false);
      },
      error: () => {
        this.data.set(null);
        this.eligibility.set(null);
        this.error.set('Error');
        this.loading.set(false);
      }
    });
  }

  edit() {
    const text = this.eligibility()?.mine?.text;
    this.score = text?.rating ?? 0;
    this.title = text?.title ?? '';
    this.body = text?.body ?? '';
    this.notice.set('');
    this.writing = true;
  }
  save() {
    const state = this.eligibility();
    if (!state?.canWrite || !this.score || !this.writing || this.error() === 'Conflict') return;
    this.send(this.api.save(this.product(),state.mine,{rating:this.score,title:this.title || null,
      body:this.body || null,language:this.language.currentCode()}),'Saved');
  }
  appeal() {
    const state = this.eligibility();
    if (state?.canAppeal && state.mine) this.send(this.api.appeal(state.mine),'Saved');
  }
  report(row:ReviewCard) {
    if (this.user() && this.reporting === row.id && this.reason) this.send(this.api.report(row,this.reason),'Sent');
  }
  private send(request:Observable<unknown>, notice:string) {
    if (this.saving() || this.loading()) return;
    this.saving.set(true);
    this.notice.set('');
    this.error.set('');
    this.write = request.subscribe({
      next: () => {
        this.saving.set(false);
        this.notice.set(notice);
        this.refresh(this.page);
        this.feedback()?.nativeElement.focus();
      },
      error: error => {
        this.saving.set(false);
        this.error.set(reviewFailure(error));
        this.feedback()?.nativeElement.focus();
      }
    });
  }
}
