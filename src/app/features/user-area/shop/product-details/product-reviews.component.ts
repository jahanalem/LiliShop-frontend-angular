import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { Observable, Subscription, map } from 'rxjs';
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
  readonly checking = signal(false);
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
  private author?:Subscription;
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
        this.refresh();
        this.loadEligibility(product, account);
      });
    });
    inject(DestroyRef).onDestroy(() => { this.read?.unsubscribe(); this.author?.unsubscribe(); this.write?.unsubscribe(); });
  }

  t(key:string) { return operationsText(this.translations,'Review'+key); }
  average(n:number) { return n.toLocaleString(this.language.currentCode(),{maximumFractionDigits:1,minimumFractionDigits:1}); }
  date(at:string) { return new Date(at).toLocaleDateString(this.language.currentCode()); }

  // Public paging and sorting never need a fresh read of private purchase evidence.
  refresh(page = 1) {
    const product = this.product();
    this.read?.unsubscribe();
    this.error.set('');
    this.loading.set(true);
    this.writing = false;
    this.reporting = '';
    this.page = page;
    this.read = this.api.page(product,page,this.sort,this.rating).subscribe({
      next: data => {
        if (product !== this.product()) return;
        this.data.set(data);
        this.loading.set(false);
      },
      error: () => {
        if (product !== this.product()) return;
        this.data.set(null);
        this.error.set('Error');
        this.loading.set(false);
      }
    });
  }

  retryEligibility() {
    if (!this.checking() && !this.saving()) this.loadEligibility(this.product(), this.user());
  }

  reload() {
    this.refresh(this.page);
    this.retryEligibility();
  }

  private loadEligibility(product:number, account:number) {
    this.author?.unsubscribe();
    this.eligibility.set(null);
    this.checking.set(!!account);
    if (!account) return;
    const accept = (result:Eligibility) => {
      if (account !== this.user() || product !== this.product()) return;
      this.eligibility.set(result.unresolved ? {...result, canWrite:false} : result);
      this.checking.set(false);
    };
    this.author = this.api.eligibility(product).subscribe({
      next: accept,
      error: () => accept({enabled:true,unresolved:true,canWrite:false,canAppeal:false,mine:null})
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
    const product = this.product(), account = this.user();
    this.saving.set(true);
    this.notice.set('');
    this.error.set('');
    this.write = request.subscribe({
      next: () => {
        if (account !== this.user() || product !== this.product()) return;
        this.saving.set(false);
        this.notice.set(notice);
        this.refresh(this.page);
        if (notice === 'Saved') this.loadEligibility(product, account);
        this.feedback()?.nativeElement.focus();
      },
      error: error => {
        if (account !== this.user() || product !== this.product()) return;
        this.saving.set(false);
        if (notice === 'Saved' && (error.status === 409 || error.status === 503)) {
          this.writing = false;
          this.loadEligibility(product, account);
        }
        this.error.set(reviewFailure(error));
        this.feedback()?.nativeElement.focus();
      }
    });
  }
}
