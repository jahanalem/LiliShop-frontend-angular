import { DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { ReturnsService, ReturnWrite, lineKey, uncertain } from 'src/app/core/services/returns.service';

export abstract class ReturnDisplay {
  readonly api = inject(ReturnsService);
  readonly destroy = inject(DestroyRef);
  private readonly tx = inject(TranslationService);
  readonly key = lineKey;
  readonly busy = signal(false);
  readonly error = signal('');
  t(key:string) { return operationsText(this.tx, 'R' + key); }
  date(time:string | null | undefined) {
    return time ? new Date(time).toLocaleString(this.api.language, {dateStyle:'medium',timeStyle:'short'}) : '—';
  }
  iso(local:string) { return local && Number.isFinite(Date.parse(local)) ? new Date(local).toISOString() : undefined; }
}

export abstract class CaseWriter extends ReturnDisplay {
  private retry?: () => void;
  submit(id:string, path:'evidence'|'decision'|'resolve', payload:Omit<ReturnWrite,'commandId'> & {expectedRevision:number},
         staff:boolean, success:()=>void) {
    if (this.busy()) return;
    if (this.retry) return this.retry();
    const command = {...payload, commandId:crypto.randomUUID()};
    const send = () => {
      this.busy.set(true);
      this.api.act(id, path, command, staff).pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: () => { this.retry = undefined; this.busy.set(false); this.error.set(''); success(); },
        error: err => {
          this.busy.set(false);
          this.retry = uncertain(err) ? send : undefined;
          this.error.set(this.retry ? 'Uncertain' : 'Conflict');
        }
      });
    };
    send();
  }
}
