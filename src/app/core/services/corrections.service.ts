import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from 'src/environments/environment';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';

interface Totals {grossMinor:number; netMinor:number; taxMinor:number}
export interface Correction extends Totals {
  id:string; number:string; originalNumber:string; issuedAt:string; effectiveDate:string; currency:string;
  rates:(Totals & {rateBps:number})[]; pdfState:string; reason:string; cashState:string;
}
export interface DocumentDecision {
  id:string; remedy:string; revision:number; accountingState:string; documentState:string; cashState:string;
  grossMinor:number; reason:string|null; rates:(Totals & {rateBps:number})[];
  basis:string|null; effectiveDate:string|null; period:string|null;
}
export interface DocumentWork {
  document:Correction; adjustmentId:string; revision:number; mailState:string;
  issue:string|null; nextAt:string|null; attempts:number;
  items:(Totals & {component:string; product:string|null; quantity:number; firstUnit:number; rateBps:number;
    productDiscountMinor:number; orderDiscountMinor:number})[];
}
export interface Desk {
  invoiceId:number|null; number:string|null; enabled:boolean; issuance:boolean; rendering:boolean; notifications:boolean;
  decisions:DocumentDecision[]; documents:DocumentWork[];
  history:{id:number; adjustmentId:string|null; action:string; actorId:number; reason:string; recordedAt:string; mailOperation:string|null;
    basis:string|null; effectiveDate:string|null; period:string|null}[];
}
export interface ReviewRow {orderId:number; remedy:string; state:string; pdfState:string|null; mailState:string|null}
export interface DocumentCommand {
  commandId:string; action:string; expectedRevision:number; invoiceId:number|null; reason:string;
  basis?:string; effectiveDate?:string; period?:string;
}

@Injectable({providedIn:'root'})
export class CorrectionsService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiUrl + 'operations/corrections';
  private readonly options = {context:new HttpContext().set(HANDLE_ERROR_LOCALLY,true)};
  private customer(order:number) { return environment.apiUrl+'orders/'+order+'/corrections'; }

  queue(page:number) { return this.http.get<ReviewRow[]>(this.url,{...this.options,params:{page}}); }
  desk(order:number) { return this.http.get<Desk>(this.url+'/'+order,this.options); }
  mine(order:number) { return this.http.get<Correction[]>(this.customer(order),this.options); }
  decide(order:number,id:string|null,command:DocumentCommand) {
    return this.http.post<{action:string;eventId:number}>(this.url+'/'+order+'/decisions'+(id?'/'+id:''),command,this.options);
  }
  pdf(order:number,id:string,staff:boolean) {
    const base = staff ? this.url+'/'+order : this.customer(order);
    return this.http.get(base+'/'+id+'/pdf',{...this.options,responseType:'blob'});
  }
}
