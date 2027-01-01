import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { Subscription } from 'rxjs';
import { LanguageService } from 'src/app/core/services/language.service';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { LinkRow, ProductRelationsService, RelationKind, RelationSet, Target } from 'src/app/core/services/product-relations.service';

@Component({
  selector:'app-product-relations-editor', standalone:true, imports:[FormsModule,MatButtonModule],
  changeDetection:ChangeDetectionStrategy.OnPush,
  templateUrl:'./product-relations-editor.component.html',
  styles:[`
    section { margin-block-start:2rem; border-block-start:1px solid currentColor; padding-block:1.5rem; }
    .line,li { display:flex; flex-wrap:wrap; gap:.625rem; align-items:center; margin-block:.65rem; }
    li { padding:.65rem; background:color-mix(in srgb,currentColor 5%,transparent); border-radius:.6rem; }
    ol,ul { padding:0; } bdi { overflow-wrap:anywhere; flex:1 1 10rem; }
    select,input { color:inherit; background:transparent; border:1px solid; padding:.55rem; border-radius:.4rem; max-width:100%; }
    option { color:CanvasText; background:Canvas; }
    fieldset { border:none; min-width:0; padding:0; }
    :focus-visible { outline:3px solid currentColor; outline-offset:3px; }
  `]
})
export class ProductRelationsEditorComponent {
  readonly product = input.required<number>();
  private readonly api = inject(ProductRelationsService);
  private readonly language = inject(LanguageService);
  private readonly translation = inject(TranslationService);
  private readonly feedback = viewChild<ElementRef<HTMLElement>>('feedback');
  readonly rows = signal<LinkRow[]>([]);
  readonly results = signal<Target[]>([]);
  readonly message = signal('');
  readonly busy = signal(false);
  readonly disabled = signal(false);
  readonly dirty = signal(false);
  readonly kinds:RelationKind[] = ['Similar','Complementary'];
  kind:RelationKind = 'Similar';
  query = '';
  revision = -1;
  private searchRequest?:Subscription;
  private work?:Subscription;

  constructor() {
    effect(cleanup => {
      const id = this.product();
      untracked(() => this.reload(id));
      cleanup(() => { this.searchRequest?.unsubscribe(); this.work?.unsubscribe(); });
    });
    effect(() => {
      this.language.currentCode();
      untracked(() => {
        this.clearSearch();
        if (this.revision >= 0 && !this.busy() && !this.dirty()) this.reload();
      });
    });
  }

  label(key:string) { return operationsText(this.translation,'Related'+key); }
  reload(id = this.product()) {
    this.work?.unsubscribe();
    this.clearSearch();
    this.rows.set([]);
    this.revision = -1;
    this.dirty.set(false);
    this.disabled.set(false);
    this.message.set('');
    this.busy.set(true);
    this.work = this.api.get(id).subscribe({
      next: result => this.accept(result,false),
      error: e => {
        this.busy.set(false);
        if ([403,404].includes(e.status)) this.disabled.set(true);
        else this.message.set('Error');
      }
    });
  }

  private accept(result:RelationSet,saved:boolean) {
    this.busy.set(false);
    if (result.sourceProductId !== this.product()) { this.message.set('Error'); return; }
    this.revision = result.revision;
    this.rows.set(result.items);
    this.dirty.set(false);
    this.message.set(saved?'Saved':'');
  }
  clearSearch() {
    this.searchRequest?.unsubscribe();
    this.results.set([]);
    this.query = '';
  }
  search() {
    const q = this.query.trim();
    if (!q || q.length>80 || this.busy() || this.message()==='Conflict') return;
    this.searchRequest?.unsubscribe();
    this.results.set([]);
    this.message.set('Loading');
    this.searchRequest = this.api.search(this.product(),q).subscribe({
      next: matches => { this.results.set(matches); this.message.set(matches.length?'':'Empty'); },
      error: () => this.message.set('Error')
    });
  }
  selected(id:number) { return id===this.product() || this.rows().some(x=>x.target.id===id); }
  add(target:Target) {
    if (this.selected(target.id) || this.rows().length>=24) return;
    this.change([...this.rows(),{target,kind:this.kind,position:this.rows().length}]);
  }
  move(index:number,offset:number) {
    const next = [...this.rows()];
    const to = index+offset;
    if (!next[index] || !next[to]) return;
    next.splice(to,0,...next.splice(index,1));
    this.change(next);
  }
  remove(id:number) { this.change(this.rows().filter(x=>x.target.id!==id)); }
  setKind(index:number,kind:RelationKind) {
    this.change(this.rows().map((row,i)=>i===index?{...row,kind}:row));
  }
  private change(rows:LinkRow[]) {
    if (this.busy() || this.message()==='Conflict') return;
    this.message.set('');
    this.rows.set(rows);
    this.dirty.set(true);
  }
  save() {
    if (!this.dirty() || this.busy() || this.revision<0 || this.message()==='Conflict') return;
    this.searchRequest?.unsubscribe();
    this.busy.set(true);
    this.work = this.api.save(this.product(),this.revision,this.rows()).subscribe({
      next: result => { this.accept(result,true); this.feedback()?.nativeElement.focus(); },
      error: e => {
        this.busy.set(false);
        this.message.set(e.status===409?'Conflict':e.status===422?'Invalid':'Error');
        this.feedback()?.nativeElement.focus();
      }
    });
  }
}
