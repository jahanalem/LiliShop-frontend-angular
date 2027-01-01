import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgOptimizedImage } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { ProductRelationsService, Shelves } from 'src/app/core/services/product-relations.service';
import { LanguageService } from 'src/app/core/services/language.service';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { MoneyPipe } from 'src/app/shared/pipes/money.pipe';

@Component({
  selector:'app-related-products', standalone:true, imports:[RouterLink,NgOptimizedImage,MoneyPipe,MatIconModule],
  changeDetection:ChangeDetectionStrategy.OnPush,
  templateUrl:'./related-products.component.html',
  styleUrl:'./related-products.component.scss'
})
export class RelatedProductsComponent {
  readonly product = input.required<number>();
  private readonly api = inject(ProductRelationsService);
  private readonly language = inject(LanguageService);
  private readonly translation = inject(TranslationService);
  readonly data = signal<Shelves|null>(null);
  readonly broken = signal<Set<number>>(new Set());

  constructor() {
    effect(cleanup => {
      this.language.currentCode();
      this.data.set(null);
      this.broken.set(new Set());
      const request = this.api.shelves(this.product()).subscribe({
        next: result => this.data.set(result),
        error: () => this.data.set(null)
      });
      cleanup(() => request.unsubscribe());
    });
  }

  fallback(id:number) { this.broken.update(ids => new Set(ids).add(id)); }
  label(key:string) { return operationsText(this.translation,'Related'+key); }
}
