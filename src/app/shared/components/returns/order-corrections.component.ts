import { Component, inject, Input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, of, Subject, switchMap } from 'rxjs';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { Correction, CorrectionsService } from 'src/app/core/services/corrections.service';
import { CorrectionCardComponent } from './correction-card.component';

@Component({
  selector:'app-order-corrections', standalone:true, imports:[CorrectionCardComponent],
  styleUrls:['./returns.scss'], template:`
    @if (docs()?.length) {
      <section>
        <h2>{{t('DTitle')}}</h2>
        <p>{{t('DHelp')}}</p>
        @for (doc of docs(); track doc.id) {
          <article><app-correction-card [doc]="doc" [orderId]="orderId" /></article>
        }
      </section>
    } @else if (docs()===null) { <p role="alert">{{t('DFailed')}}</p> }
  `
})
export class OrderCorrectionsComponent {
  @Input({required:true}) orderId!:number;
  private readonly api = inject(CorrectionsService);
  private readonly translations = inject(TranslationService);
  private readonly selection = new Subject<number>();
  readonly docs = signal<Correction[]|null>([]);
  t(key:string) { return operationsText(this.translations,key); }

  constructor() {
    this.selection.pipe(switchMap(id=>this.api.mine(id).pipe(catchError(()=>of(null)))),
      takeUntilDestroyed()).subscribe(rows=>this.docs.set(rows));
  }

  ngOnChanges() {
    this.docs.set([]);
    this.selection.next(this.orderId);
  }
}
