import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { environment } from 'src/environments/environment';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';
import { LanguageService } from './language.service';

export interface Availability { enabled:boolean; voluntary:boolean; revision:string; content:string; voluntaryTerms:string }
export interface Units { shipmentId:string; orderItemId:number; quantity:number }
export interface ReturnLine extends Omit<Units,'quantity'> { released:number; state:string; requested:number; received?:number; inspected?:number }
export interface Capacity { shipmentId:string; orderItemId:number; name:string; dispatched:number; available:number }
export interface Intake {
  kind:string; culture:string; name:string; email:string; contract:string; statement:string;
  full:boolean; items:Units[]; confirmed:boolean; policyRevision:string;
  activatedAt?:string; channel?:string; declaredAt?:string; receivedAt?:string;
}
export interface Receipt {reference:string; receivedAt:string}
export interface CaseRow extends Receipt {
  id:string; kind:string; route:string; orderId?:number; state:string; reviewAt?:string;
  repayBy?:string; urgent:boolean; mailReview:boolean; cursor:number;
}
export interface Fact {
  id:number; kind:string; status:string; shipmentId?:string; source?:string; reference?:string; actorId?:number; occurredAt?:string;
}
export interface Notice {id:string; kind:string; state:string; revision:number; attempts:number; publishedAt:string}
export interface ReturnCase extends Receipt {
  id:string; kind:string; route:string; orderId?:number; state:string; revision:number; declaredAt?:string;
  reviewAt?:string; channel?:string; policyRevision?:string; instructions?:string;
  original?:Intake; items:ReturnLine[]; evidence:Fact[]; notices:Notice[];
  history:{id:number; action:string; recordedAt:string; actorId?:number; reason?:string}[];
  deadlines:{withdrawalBy?:string; longStop?:string; sendBackBy?:string; repayBy?:string; basis:string;
    sendingProved:boolean; collectionOffered:boolean; urgent:boolean};
}
export interface ReturnOrder {balances:Capacity[]; cases:ReturnCase[]}
export type ReturnWrite = { commandId:string; expectedRevision:number; [key:string]:unknown };

@Injectable({providedIn:'root'})
export class ReturnsService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiUrl;
  private readonly options = {context:new HttpContext().set(HANDLE_ERROR_LOCALLY,true)};
  readonly language = inject(LanguageService).currentCode();
  readonly policy = toSignal(this.http.get<Availability>(this.url + 'withdrawals/content/' + this.language,
    this.options).pipe(catchError(() => of(null))));

  order(id:number, staff=false) {
    return this.http.get<ReturnOrder>(this.url + (staff ? 'operations/' : '') + 'orders/' + id + '/returns', this.options);
  }
  submit(cmd:Intake & {commandId:string}, orderId?:number, staff=false) {
    const path = staff ? 'operations/returns' : orderId ? 'orders/' + orderId + '/returns' : 'withdrawals';
    return this.http.post<Receipt>(this.url + path, cmd, this.options);
  }
  queue(kind:string, state:string, reviewOnly:boolean, before?:number) {
    return this.http.get<CaseRow[]>(this.url + 'operations/returns',
      {...this.options,params:{ ...(kind ? {kind} : {}), ...(state ? {state} : {}), reviewOnly, ...(before ? {before} : {}) }});
  }
  detail(id:string, order?:number) {
    return this.http.get<ReturnCase>(this.url + 'operations/returns/' + encodeURIComponent(id),
      {...this.options,params:order ? {order} : {}});
  }
  act(id:string, path:'evidence'|'decision'|'resolve', command:ReturnWrite, staff=true) {
    const base = (staff ? 'operations/' : '') + 'returns/' + (path==='resolve' ? 'messages/' : '');
    return this.http.post(this.url + base + encodeURIComponent(id) + '/' + path, command, this.options);
  }
}

export function uncertain(error:{status?:number}) {
  return !error.status || error.status === 408 || error.status >= 500;
}
export function lineKey(line: Pick<Capacity,'shipmentId'|'orderItemId'>) {
  return line.shipmentId + '/' + line.orderItemId;
}
export function units(lines:Capacity[], counts:Record<string,number|null>) {
  return lines.map(l => ({shipmentId:l.shipmentId, orderItemId:l.orderItemId, quantity:counts[lineKey(l)] ?? 0}))
    .filter(x => x.quantity > 0);
}
export function within(lines:Capacity[], counts:Record<string,number|null>) {
  return lines.every(l => {
    const n = counts[lineKey(l)] ?? 0;
    return Number.isSafeInteger(n) && n >= 0 && n <= l.available;
  });
}
