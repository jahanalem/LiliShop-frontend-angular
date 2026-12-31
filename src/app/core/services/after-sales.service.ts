import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from 'src/environments/environment';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';
import { ShipmentQuantity } from 'src/app/shared/models/shipments';

export interface CaseLine {
  orderItemId: number;
  name: string;
  purchased: number;
  dispatched: number;
  pending: number;
  cancelled: number;
  available: number;
}
export interface CaseSummary {
  id: string;
  orderId?: number;
  kind: string;
  state: string;
  remedy: string;
  receivedAt: string;
}
export interface CaseView extends CaseSummary {
  revision: number;
  items: (ShipmentQuantity & { released: number; state: string })[];
  messages: { kind: string; publishedAt: string }[];
}
export interface CaseDetail {
  case: CaseView;
  events: { id: number; source: string; actorId: number; action: string; reason: string; recordedAt: string }[];
  attempts: number;
  nextAttemptAt?: string;
}
export interface OrderCases {
  orderRevision: number;
  canCancel: boolean;
  lines: CaseLine[];
  cases: CaseView[];
}
export interface CaseCommand { commandId: string; reason: string }
export interface CancelRequest extends CaseCommand { expectedOrderRevision: number; items: ShipmentQuantity[] }
export interface RetryRequest extends CaseCommand { expectedRevision: number }
export interface QueueItem extends CaseSummary { cursor: number }

@Injectable({providedIn: 'root'})
export class AfterSalesService {
  private readonly http = inject(HttpClient);
  private readonly options = { context: new HttpContext().set(HANDLE_ERROR_LOCALLY, true) };
  private readonly queue = environment.apiUrl + 'operations/cases';
  private order(id: number, admin: boolean) {
    return environment.apiUrl + (admin ? 'operations/' : '') + 'orders/' + id;
  }
  read(id: number, admin: boolean) {
    return this.http.get<OrderCases>(this.order(id, admin) + '/after-sales', this.options);
  }
  cancel(id: number, admin: boolean, cmd: CancelRequest) {
    return this.http.post<{caseId: string}>(this.order(id, admin) + '/cases', cmd, this.options);
  }
  page(openOnly: boolean, before?: number) {
    return this.http.get<QueueItem[]>(this.queue, { ...this.options, params: { openOnly, ...(before ? { before } : {}) } });
  }
  detail(id:string, order?:number) {
    return this.http.get<CaseDetail>(this.queue + '/' + encodeURIComponent(id),
      {...this.options,params:order ? {order} : {}});
  }
  retry(id: string, cmd: RetryRequest) {
    return this.http.post(this.queue + '/' + encodeURIComponent(id) + '/retry', cmd, this.options);
  }
}
