import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from 'src/environments/environment';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';

export interface Selection {
  component:'Units'|'Price'|'Freight'; sourceOrdinal:number; firstUnit:number; quantity:number;
  amountMinor?:number|null; caseItemId?:string|null;
}
export interface Remedy {
  remedyKey:string; kind:string; caseId:string|null; reason:string; policyReference:string; selections:Selection[];
}
export interface Slice {
  selection:Selection; rateBps:number; productDiscountMinor:number; orderDiscountMinor:number;
  grossMinor:number; netMinor:number; taxMinor:number;
}
export interface Source {
  budget:{component:'Units'|'Freight'; sourceOrdinal:number; rateBps:number; originalMinor:number;
    creditedMinor:number; available:{firstUnit:number; quantity:number; remainingMinor:number}[]};
  orderItemId:number|null; invoiceLineId:number|null; name:string|null; purchased:number; listUnitMinor:number|null; unitMinor:number|null;
  productDiscountMinor:number; orderDiscountMinor:number; originalNetMinor:number; originalTaxMinor:number;
}
export interface FinanceCase {
  id:string; kind:string; state:string; repayBy:string|null; reviewAt:string|null; evidence:string[];
  lines:{id:string; orderItemId:number; eligible:number; shipmentId:string|null}[];
}
interface Obligation {
  id:string; remedyKey:string; kind:string; caseId:string|null; grossMinor:number; cashMinor:number;
  cashState:string; accountingState:string; documentState:string; invoiceId:number|null;
  approvedAt:string; reason:string; policyReference:string; items:Slice[];
}
export interface FinancialView {
  orderId:number; revision:string; enabled:boolean; reservationsEnabled:boolean; block:string|null;
  cash:{capturedMinor:number;successfulMinor:number;heldMinor:number;externalMinor:number;
    rawRemainingMinor:number;displayRemainingMinor:number;issue:string|null}|null;
  invoiceNumber:string|null; sources:Source[]; cases:FinanceCase[]; history:Obligation[];
  events:{action:string;reason:string;actorId:number;at:string;adjustmentId:string|null}[];
  voidableId:string|null; urgent:boolean;
}
export interface Preview { view:FinancialView; items:Slice[]; totalMinor:number; previewHash:string|null }
export interface FinanceRow {orderId:number;repayBy:string|null;heldMinor:number;needsReview:boolean}
export interface FinanceWrite {
  commandId:string; expectedRevision?:string; previewHash?:string; remedy?:Remedy; reason?:string; withdrawalReference?:string;
}

@Injectable({providedIn:'root'})
export class FinanceService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiUrl + 'operations/finance';
  private readonly options = {context:new HttpContext().set(HANDLE_ERROR_LOCALLY,true)};

  queue(page:number) {
    return this.http.get<FinanceRow[]>(this.url,{...this.options,params:{page}});
  }
  preview(order:number, remedy:Remedy|null) {
    const action = remedy ? '/preview' : '/review';
    return this.http.post<Preview>(this.url+'/'+order+action,remedy,this.options);
  }
  write(order:number, action:string, command:FinanceWrite) {
    return this.http.post<{eventId:number; adjustmentId:string|null; action:string}>(
      this.url+'/'+order+'/'+action,command,this.options);
  }
  progress(order:number) {
    return this.http.get<{hasOutstandingReservation:boolean}>(
      environment.apiUrl+'orders/'+order+'/financial-progress',this.options);
  }
}
