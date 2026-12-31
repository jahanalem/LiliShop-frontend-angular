import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from 'src/environments/environment';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';

export interface WarehouseRow {
  id:string; orderId:number; kind:string; state:string; cursor:number; outstanding:number;
  inspection:number; pending:number; review:number; posted:number;
}
export interface WarehousePage {enabled:boolean; postingEnabled:boolean; cases:WarehouseRow[]}
export interface WarehouseLine {
  id:string; orderItemId:number; shipmentId?:string; productId:number; variantId:number; name:string;
  sku?:string; state:string; held:number; received:number; final:number; available:number; posted:number;
}
export interface Arrival {
  id:string; caseItemId?:string; receiptKey:string; quantity:number; allocated:number; exceptional:number;
  unclassified:number; productId?:number; variantId?:number; condition:string; location:string;
  evidence:string; receiverId:number; receivedAt:string; exceptionOfId?:string; cursor:number;
}
export interface Decision {
  id:string; revision:number; caseItemId:string; receiptId?:string; reassessesId?:string;
  decisionKey:string; quantity:number; remaining:number; condition:string; outcome:string;
  location:string; evidence:string; inspectorId:number; custodyAt:string; state:string; issue?:string;
  attempts:number; nextAttemptAt?:string; postedAt?:string; movementId?:number; delta?:number; movement?:string;
}
export interface WarehouseDetail {
  id:string; orderId:number; kind:string; state:string; revision:number; lines:WarehouseLine[];
  receipts:Arrival[]; decisions:Decision[];
  history:{id:number; recordedAt:string; actorId:number; action:string; reason:string}[];
}
export interface TaskTarget {
  kind:'Receive'|'Inspect'|'Retry'; line?:WarehouseLine; receipt?:Arrival; exception?:Arrival;
  decision?:Decision; detail?:WarehouseDetail;
}
export interface WarehouseWrite {
  commandId:string; expectedRevision:number; reason:string; verified:boolean;
  caseId?:string; caseItemId?:string; quantity?:number; productId?:number; variantId?:number;
  receiptId?:string; reassessesId?:string; decisionKey?:string; receiptKey?:string; exceptionOfId?:string;
  receivedAt?:string; custodyAt?:string; outcome?:string; location?:string; evidence?:string; condition?:string;
}

@Injectable({providedIn:'root'})
export class WarehouseService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiUrl + 'operations/warehouse';
  private readonly options = {context:new HttpContext().set(HANDLE_ERROR_LOCALLY,true)};

  queue(workOnly:boolean, orderId?:number|null, before?:number) {
    return this.http.get<WarehousePage>(this.url, {...this.options,
      params:{workOnly, ...(orderId ? {orderId}:{}), ...(before ? {before}:{})}});
  }
  exceptions(before?:number) {
    return this.http.get<Arrival[]>(this.url+'/exceptions', {...this.options,params:before ? {before}:{}});
  }
  detail(id:string, order?:number) {
    return this.http.get<WarehouseDetail>(this.url+'/cases/'+encodeURIComponent(id),
      {...this.options,params:order ? {order} : {}});
  }
  write(target:TaskTarget, request:WarehouseWrite) {
    const path = target.kind==='Retry' ? 'dispositions/'+encodeURIComponent(target.decision!.id)+'/retry'
      : target.kind==='Inspect' ? 'inspections' : 'receipts';
    return this.http.post<{id:string;revision:number}>(this.url+'/'+path,request,this.options);
  }
}
