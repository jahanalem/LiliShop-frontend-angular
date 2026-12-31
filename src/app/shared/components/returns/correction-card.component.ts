import { Component, DestroyRef, inject, Input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { Correction, CorrectionsService } from 'src/app/core/services/corrections.service';
import { MoneyPipe } from '../../pipes/money.pipe';

type CustomerDocument = Omit<Correction,'cashState'|'reason'> & Partial<Pick<Correction,'cashState'|'reason'>>;

@Component({
  selector:'app-correction-card', standalone:true, imports:[MoneyPipe,MatButtonModule],
  styleUrls:['./returns.scss'], template:`
    <h3>{{t('FIssued')}} · <bdi>{{doc.number}}</bdi></h3>
    <p>{{t('DOriginal')}} <bdi>{{doc.originalNumber}}</bdi> · {{t('DIssueDate')}} <bdi>{{doc.issuedAt.slice(0,10)}}</bdi>
      · {{t('DEffective')}} <bdi>{{doc.effectiveDate}}</bdi></p>
    @if (doc.reason) { <p>{{t('FReason')}} · <bdi>{{doc.reason}}</bdi></p> }
    @if (doc.cashState==='Reserved') { <p>{{t('FProgress')}}</p> }
    @if (doc.cashState==='Succeeded') { <p>{{t('RefundConfirmed')}} · {{t('RefundBank')}}</p> }
    @if (doc.cashState==='Uncertain' || doc.cashState==='Review') {
      <p class="attention">{{t('RefundChecking')}}</p>
    }
    @if (doc.cashState==='Processing') { <p>{{t('RefundProcessing')}}</p> }
    @if (doc.cashState==='NoCash') { <p>{{t('FNoCash')}}</p> }
    <strong>{{t('FGross')}} <bdi>{{doc.grossMinor/100 | money:doc.currency}}</bdi></strong>
    @for (r of doc.rates; track r.rateBps) {
      <p>{{t('FNet')}} <bdi>{{r.netMinor/100 | money:doc.currency}}</bdi> ·
        {{t('FTax')}} <bdi>{{r.rateBps/100}}% {{r.taxMinor/100 | money:doc.currency}}</bdi></p>
    }
    @if (doc.pdfState==='Archived') {
      <button mat-stroked-button [disabled]="busy()" (click)="download()">{{t('DDownload')}}</button>
    } @else { <p role="status">{{t('DPdfPending')}}</p> }
    @if (failed()) { <p role="alert">{{t('DFailed')}}</p> }
  `
})
export class CorrectionCardComponent {
  @Input({required:true}) doc!:CustomerDocument;
  @Input({required:true}) orderId!:number;
  @Input() staff = false;
  @Input() downloadFromOrder?: (document:CustomerDocument) => void;
  private readonly destroy = inject(DestroyRef);
  private readonly api = inject(CorrectionsService);
  private readonly translations = inject(TranslationService);
  readonly failed = signal(false);
  readonly busy = signal(false);
  t(key:string) { return operationsText(this.translations,key); }

  download() {
    if (this.busy() || this.doc.pdfState!=='Archived') return;
    if (this.downloadFromOrder) return this.downloadFromOrder(this.doc);
    this.failed.set(false);
    this.busy.set(true);
    const doc = this.doc;
    this.api.pdf(this.orderId,doc.id,this.staff).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next:file=>{
        this.busy.set(false);
        if (!file.size || file.type!=='application/pdf') { this.failed.set(true); return; }
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = doc.number+'.pdf';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
      },
      error:()=>{this.busy.set(false); this.failed.set(true);}
    });
  }
}
