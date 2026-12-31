import { distinctUntilChanged, map, skip } from 'rxjs';
import type { AccountService } from './account.service';
import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from 'src/environments/environment';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';

// Ignore token rotation for the same principal, but invalidate open records on
// sign-out, a different principal or a role change.
export function identityChanged(account:AccountService) {
  return account.currentUser$.pipe(
    map(user => user ? JSON.stringify([user.id ?? user.email,user.role]) : ''),
    distinctUntilChanged(), skip(1)
  );
}

export interface ProgressLine {
  line: { orderItemId:number; name:string; purchased:number; dispatched:number; pending:number; cancelled:number; available:number };
  delivered:number|null;
  requested:number;
  received:number;
  inspected:number;
  availableToRequest:number|null;
}

export interface OrderWorkflow {
  orderId:number;
  asOf:string;
  orderedAt:string;
  paidAt:string|null;
  invoicedAt:string|null;
  reserved:boolean;
  canCancel:boolean;
  documentReview:boolean;
  refundReview:boolean;
  lines:ProgressLine[];
  cases:{id:string; kind:string; isReturn:boolean; state:string; receivedAt:string; needsRemedyReview:boolean; warehouseAvailable:boolean}[];
  credits:{id:string; caseId:string|null; grossMinor:number; currency:string; cash:string; document:string; approvedAt:string}[];
  history:{id:number; at:string; action:string; caseId:string|null}[];
  moreHistory:boolean;
  moreCases:boolean;
  moreCredits:boolean;
}

export interface WorkRow {
  orderId:number|null;
  caseId:string|null;
  area:'returns'|'cases'|'orders'|'warehouse'|'refunds'|'corrections'|'inbox';
  state:string;
  recordedAt:string|null;
  repayBy:string|null;
  reviewAt:string|null;
  quantity:number|null;
  inboxId:number|null;
}

export interface WorkPage {
  filter:string;
  page:number;
  total:number;
  asOf:string;
  enabled:boolean|null;
  rows:WorkRow[];
}

@Injectable({providedIn:'root'})
export class WorkflowService {
  private readonly http = inject(HttpClient);
  private readonly context = new HttpContext().set(HANDLE_ERROR_LOCALLY,true);

  order(id:number, staff:boolean, before?:number) {
    const url = environment.apiUrl + (staff ? 'operations/' : '') + 'orders/' + id + '/workflow';
    return this.http.get<OrderWorkflow>(url,{context:this.context, params:before ? {before} : {}});
  }

  queue(filter:string, page:number, order?:number) {
    return this.http.get<WorkPage>(environment.apiUrl+'operations/workflow',{
      context:this.context, params:{filter,page,...(order ? {order} : {})}
    });
  }
}
