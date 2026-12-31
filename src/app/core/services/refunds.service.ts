import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from 'src/environments/environment';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';

interface RefundControls {
  submission:boolean;
  reconciliation:boolean;
}

export interface RefundQueue extends RefundControls {
  lastScan:string|null;
  queued:number;
  attention:number;
  unmatched:number;
  scanIssue?:string|null;
  findings?:{id:number; reference:string; observedAt:string; outcome:string}[];
  rows:{orderId:number; reference:string; state:string; issue:string|null; due:string|null}[];
}

export interface RefundAttempt {
  id:string;
  number:number|null;
  state:string;
  amountMinor:number;
  observedAt:string|null;
  firstSendAt:string|null;
  deadline:string|null;
  issue:string|null;
  nextAt:string|null;
  sendCount:number;
  providerReference?:string|null;
  providerState?:string|null;
}

export interface RefundObligation {
  id:string;
  reference:string;
  cashState:string;
  cashMinor:number;
  documentState:string;
  actions:string[];
  attempts:RefundAttempt[];
}

export interface RefundDesk extends RefundControls {
  orderId:number;
  revision:string;
  issue:string|null;
  repayBy:string|null;
  capturedMinor:number;
  heldMinor:number;
  externalMinor:number;
  successfulMinor:number;
  rawRemainingMinor:number;
  adjustments:RefundObligation[];
  external:RefundAttempt[];
  history:{at:string; actorId:number; action:string; reason:string}[];
}

export type RefundAction = 'Submit'|'Reconcile'|'Replace'|'Match';
export interface RefundCommand {
  commandId:string;
  expectedRevision:string;
  action:RefundAction;
  adjustmentId:string|null;
  reason:string;
  externalId?:string;
}

export interface CustomerRefund {
  reference:string;
  state:'Requested'|'Reserved'|'Approved'|'Processing'|'Uncertain'|'Confirmed'|'Review';
  amountMinor:number;
}

@Injectable({providedIn:'root'})
export class RefundsService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiUrl + 'operations/refunds';
  private readonly options = {context:new HttpContext().set(HANDLE_ERROR_LOCALLY,true)};

  queue(page:number) {
    return this.http.get<RefundQueue>(this.url,{...this.options,params:{page}});
  }
  desk(order:number) {
    return this.http.get<RefundDesk>(this.url+'/'+order,this.options);
  }
  decide(order:number,command:RefundCommand) {
    return this.http.post<{eventId:number; action:string}>(this.url+'/'+order+'/decisions',command,this.options);
  }
  mine(order:number) {
    return this.http.get<CustomerRefund[]>(environment.apiUrl+'orders/'+order+'/refunds',this.options);
  }
}
