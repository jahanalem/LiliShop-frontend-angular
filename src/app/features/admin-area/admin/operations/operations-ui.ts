import { ChangeDetectionStrategy, Component, inject, Input, LOCALE_ID, Pipe, PipeTransform } from '@angular/core';

import { DatePipe } from '@angular/common';

import { ClipboardModule } from '@angular/cdk/clipboard';

import { MatButtonModule } from '@angular/material/button';

import { MatIconModule } from '@angular/material/icon';

import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';

import { TranslationService } from 'src/app/core/i18n/translation.service';

import { operationsText } from 'src/app/core/i18n/operations-text';

import { formatMoney } from 'src/app/shared/currency';

import { SavedLine } from 'src/app/shared/models/operations';



@Pipe({name:'opsText', standalone:true, pure:false})

export class OperationsTextPipe implements PipeTransform {

  private translation = inject(TranslationService);

  transform(key: string): string { return operationsText(this.translation, key); }

}

export class OperationsDisplay {

  private translation = inject(TranslationService);

  private locale = inject(LOCALE_ID);

  t(key: string): string { return operationsText(this.translation,key); }

  money(value: number|null|undefined, currency: string|null): string { return formatMoney(value,currency,this.locale) ?? this.t('Unavailable'); }

  minor(value: number|null|undefined, currency: string|null): string {

    return value == null ? this.t('Unavailable') : `${new Intl.NumberFormat(this.locale).format(value)} ${this.t('MinorUnits')} · ${currency?.toUpperCase() ?? this.t('Unavailable')}`;

  }

  time(value: string|null|undefined): string { return value ? new DatePipe(this.locale).transform(value,'medium','UTC') ?? this.t('Unavailable') : this.t('NotRecorded'); }

  failure(status: number): string { return status === 401 || status === 403 ? 'Forbidden' : status === 404 ? 'MissingRecord' : status === 422 || status === 400 ? 'InvalidFilters' : 'Temporary'; }

}

@Component({selector:'app-ops-badge',standalone:true,changeDetection:ChangeDetectionStrategy.OnPush,imports:[OperationsTextPipe],

  template:'<span class="badge" [class.good]="good" [class.attention]="attention">{{ value | opsText }}</span>',

  styles:[`:host{display:inline-block}.badge{display:inline-flex;align-items:center;padding:.3rem .65rem;border:1px solid var(--ls-border);border-radius:999px;font-size:.78rem;font-weight:600;line-height:1.4;background:var(--ls-surface-2);color:var(--ls-text);white-space:normal}.good{border-color:#619579;background:light-dark(#edf8f1,#173c28);color:light-dark(#235b3c,#bde9ca)}.attention{border-color:#bf9659;background:light-dark(#fff5e5,#46331c);color:light-dark(#815513,#ffe0aa)}`]})

export class OperationsBadgeComponent {

  @Input() value = 'NotRecorded';

  get good() { return ['PaymentVerified','Complete','Completed','Accepted','Captured','RecoveredFromInvoice','Matched','Done','ReadyForPacking'].includes(this.value); }

  get attention() { return ['Review','ReviewRequired','UnknownDelivery','LeaseExpired','Expired','Cancelled','Unresolved','Unavailable','Conflict','RequiresAttention'].includes(this.value); }

}

@Component({selector:'app-ops-id',standalone:true,changeDetection:ChangeDetectionStrategy.OnPush,imports:[ClipboardModule,MatButtonModule,MatIconModule,OperationsTextPipe],

  template:`@if(value !== null && value !== undefined) { <span class="identifier"><bdi>{{ value }}</bdi><button mat-icon-button type="button" [cdkCopyToClipboard]="text" [attr.aria-label]="('Copy' | opsText) + ': ' + text"><mat-icon>content_copy</mat-icon></button></span> } @else { <span>{{ 'NotRecorded' | opsText }}</span> }`,

  styles:[`.identifier{display:inline-flex;align-items:center;gap:.25rem;max-width:100%}bdi{font: .82rem ui-monospace,monospace;overflow-wrap:anywhere;direction:ltr}button{flex-shrink:0;--mdc-icon-button-state-layer-size:32px;width:32px;height:32px;padding:4px}mat-icon{font-size:16px;width:16px;height:16px}`]})

export class OperationsIdComponent { @Input() value: string|number|null|undefined = null; get text() { return String(this.value ?? ''); } }

@Component({
  selector:'app-ops-nav', standalone:true, changeDetection:ChangeDetectionStrategy.OnPush,
  imports:[RouterLink,RouterLinkActive,OperationsTextPipe],
  template:`<nav [attr.aria-label]="'Title' | opsText">
    <a class="home" routerLink="/admin/operations/workflow" routerLinkActive="selected" ariaCurrentWhenActive="page">
      {{'FlowWork' | opsText}}
    </a>
    @if (back) {
      <a routerLink="/admin/operations/workflow" [queryParams]="back">{{'FlowBack' | opsText}}</a>
    }
    @if (order && !onOrder) {
      <a [routerLink]="['/admin/operations/orders',order]" [queryParams]="source">{{'FlowOverview' | opsText}} #<bdi>{{order}}</bdi></a>
    }
    @for (group of groups; track group.title) {
      <div role="group" [attr.aria-label]="group.title | opsText">
        <strong>{{group.title | opsText}}</strong>
        @for (link of group.links; track link[1]) {
          <a [queryParams]="target(link[1])" [routerLink]="link[1]==='processing'?'/admin/fulfillment':'/admin/operations/'+link[1]"
             routerLinkActive="selected" ariaCurrentWhenActive="page">{{link[0] | opsText}}</a>
        }
      </div>
    }
  </nav>`,
  styles:[`
    nav { margin-block:1rem; padding:.7rem; border:1px solid var(--ls-border); border-radius:1rem;
      background:var(--mat-sys-surface); display:grid; gap:.45rem; }
    div { display:flex; flex-wrap:wrap; align-items:center; gap:.25rem; min-width:0; }
    strong { flex:0 1 11rem; color:var(--ls-text-soft); font-size:.82rem; padding-inline:.65rem; }
    a { border-radius:.5rem; padding:.65rem; color:var(--ls-text); text-decoration:none; line-height:1.35;
      font-size:.9rem; font-weight:550; white-space:normal; overflow-wrap:anywhere; }
    .home,.selected { color:var(--ls-brand-text); font-weight:700; }
    .selected,a:hover { background:var(--mat-sys-surface-container-high); text-decoration:underline; text-underline-offset:.25rem; }
    a:focus-visible { outline:2px solid var(--ls-brand); outline-offset:-2px; }
    @media(max-width:50rem) { strong { flex-basis:100%; } div { border-top:1px solid var(--ls-border);padding-top:.6rem; } }
  `]
})
export class OperationsNavComponent {
  private readonly route = inject(ActivatedRoute);
  get source() {
    const p = this.route.snapshot.queryParamMap;
    return {wf:p.get('wf'),wp:p.get('wp'),wo:p.get('wo')};
  }
  get back() {
    const p = this.source;
    return p.wf ? {filter:p.wf,page:p.wp,order:p.wo} : null;
  }
  get onOrder() { return this.route.snapshot.data['kind']==='orders'; }
  get order() {
    const snapshot = this.route.snapshot;
    const id = Number(snapshot.data['kind']==='orders' ? snapshot.paramMap.get('id') : snapshot.queryParamMap.get('order'));
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }
  target(area:string) {
    if (!this.order || !['warehouse','finance','refunds','corrections'].includes(area)) return null;
    return {...this.source, order:this.order};
  }
  readonly groups = [
    {title:'FlowSales',links:[['checkouts','checkouts'],['inbox','inbox'],['processing','processing'],['dispatch','dispatch']]},
    {title:'FlowCases',links:[['CaseQueue','cases'],['RQueue','returns'],['WWarehouse','warehouse']]},
    {title:'FlowMoney',links:[['FTitle','finance'],['RefundTitle','refunds'],['DTitle','corrections']]},
    {title:'FlowSupport',links:[['ReviewTitle','reviews'],['mail','mail'],['controls','controls'],['audit','audit']]}
  ];
}

@Component({selector:'app-ops-lines',standalone:true,changeDetection:ChangeDetectionStrategy.OnPush,imports:[RouterLink,OperationsTextPipe,OperationsBadgeComponent],template:`

  <div class="table-scroll"><table class="purchased-lines"><thead><tr><th scope="col">{{ 'Product' | opsText }}</th><th scope="col">{{ 'Quantity' | opsText }}</th><th scope="col">{{ 'UnitPrice' | opsText }}</th><th scope="col">{{ 'LineState' | opsText }}</th><th scope="col">{{ 'Reservation' | opsText }}</th><th scope="col">{{ 'Deduction' | opsText }}</th><th scope="col">{{ 'CompletedAt' | opsText }} · UTC</th></tr></thead>

  <tbody>@for(line of lines;track line.orderItemId){<tr><td><a [routerLink]="['/admin/products/edit',line.productId]">{{ line.name }}</a><small>{{ 'Line' | opsText }} {{ line.orderItemId }} · {{ line.sku ?? ('Unavailable' | opsText) }}</small><small>{{ 'Variant' | opsText }} {{ line.productVariantId ?? ('Unavailable' | opsText) }}</small></td><td>{{ line.quantity }}</td><td><bdi>{{ money(line.unitPrice,currency) }}</bdi></td><td><app-ops-badge [value]="line.evidenceState==='Conflict' ? 'Conflict' : line.completed ? 'Done' : 'Remaining'" /></td><td>{{ line.reservationId ?? ('NotRecorded' | opsText) }}</td><td>{{ line.deductionId ?? ('NotRecorded' | opsText) }}</td><td>{{ time(line.completedAt) }}</td></tr>}</tbody></table></div><p class="muted">{{ 'StockHelp' | opsText }}</p>`,styleUrls:['./operations.scss']})

export class OperationsLinesComponent extends OperationsDisplay { @Input() lines: SavedLine[] = []; @Input() currency: string|null = null; }
