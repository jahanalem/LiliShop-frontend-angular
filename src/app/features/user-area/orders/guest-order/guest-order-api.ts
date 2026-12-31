import { HttpBackend, HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { throwError, timeout } from 'rxjs';
import type { CancelRequest, OrderCases } from 'src/app/core/services/after-sales.service';
import type { Correction } from 'src/app/core/services/corrections.service';
import { LanguageService } from 'src/app/core/services/language.service';
import type { CustomerRefund } from 'src/app/core/services/refunds.service';
import type { Availability, Intake, ReturnOrder, ReturnWrite } from 'src/app/core/services/returns.service';
import type { OrderWorkflow } from 'src/app/core/services/workflow.service';
import type { CheckoutView } from 'src/app/shared/models/checkout';
import type { IInvoice } from 'src/app/shared/models/invoice';
import type { IOrder } from 'src/app/shared/models/order';

export interface OrderGrant {
  scope: 'None' | 'Challenge' | 'Read' | 'Recovery';
  csrf?: string;
  orderId?: number;
  expiresInSeconds?: number;
  canRecover: boolean;
  canRead: boolean;
  canAct: boolean;
  canLink: boolean;
}
export interface OrderDetail {
  order: IOrder;
  workflow: Pick<OrderWorkflow,'asOf'|'paidAt'|'invoicedAt'|'lines'>;
  cases: OrderCases;
  returns: ReturnOrder;
  refunds: CustomerRefund[];
  corrections: Omit<Correction, 'cashState'|'reason'>[];
  invoice: IInvoice | null;
  invoicePdfReady: boolean;
}
export type OrderAction = { orderId:number } & (
  {purpose:'Cancel'; cancellation:CancelRequest} |
  {purpose:'Return'; expectedOrderRevision:number; declaration:Intake & {commandId:string}} |
  {purpose:'Evidence'; caseId:string; evidence:ReturnWrite}
);
export type GuestDocument = {invoice:number} | {correction:string};
export type LinkProof = {commandId:string; password:string; twoFactorCode?:string; consent:true};

export const orderPilot = () => location.protocol === 'https:' && location.hostname === 'localhost';
const root = '/api/guest/orders/';
const refuse = () => throwError(() => ({status:403}));

// No account interceptor, automatic refresh, command replay, or global error reporting.
// Only explicit link operations carry both credentials. No grant is kept on the service.
@Injectable({providedIn:'root'})
export class GuestOrderApi {
  private readonly http = new HttpClient(inject(HttpBackend));
  private readonly language = inject(LanguageService);
  private options(grant?:OrderGrant, token?:string) {
    return {
      withCredentials:true, cache:'no-store' as const, redirect:'error' as const, referrerPolicy:'no-referrer' as const,
      headers: {
        'X-Guest-Request':'1', 'X-Guest-Mode': token ? 'link' : 'order',
        'Accept-Language':this.language.currentCode(),
        ...(grant?.csrf ? {'X-Guest-CSRF':grant.csrf} : {}),
        ...(token ? {Authorization:'Bearer ' + token} : {})
      }
    };
  }
  private request<T>(method:string, route:string, grant?:OrderGrant, body?:unknown, token?:string) {
    if (!orderPilot() || (grant && !grant.csrf) || (token !== undefined && !token)) return refuse();
    return this.http.request<T>(method, root + route, { ...this.options(grant, token), body }).pipe(timeout(30000));
  }

  inspect(token?:string) { return this.request<OrderGrant>('GET','session',undefined,undefined,token); }
  end(grant:OrderGrant) { return this.request<void>('DELETE','session',grant); }
  challenge(grant:OrderGrant,reference:string,email:string) {
    return this.request<OrderGrant>('POST','challenge',grant.scope === 'None' ? undefined : grant,{ reference,email });
  }
  verify(grant:OrderGrant,code:string) { return this.request<OrderGrant>('POST','verify',grant,{code}); }
  detail(grant:OrderGrant) { return this.request<OrderDetail>('GET','detail',grant); }
  policy(language:string) {
    if (!orderPilot() || !/^[a-z]{2}$/.test(language)) return refuse();
    return this.http.get<Availability>('/api/withdrawals/content/' + language, {cache:'no-store',redirect:'error'}).pipe(timeout(15000));
  }
  elevate(grant:OrderGrant,request:OrderAction) { return this.request<OrderGrant>('POST','elevation',grant,request); }
  submit(grant:OrderGrant,request:OrderAction,code:string) {
    return this.request<{reference?:string}>('POST','actions',grant,{request,code});
  }
  linkChallenge(grant:OrderGrant,token:string,proof:LinkProof) {
    return this.request<OrderGrant>('POST','link/challenge',grant,proof,token);
  }
  link(grant:OrderGrant,token:string,commandId:string,code:string) {
    return this.request<{linked:boolean}>('POST','link',grant,{code,commandId,consent:true},token);
  }
  document(grant:OrderGrant,document:GuestDocument) {
    if (!orderPilot() || !grant.csrf || grant.scope!=='Read') return refuse();
    const path = 'invoice' in document
      ? Number.isSafeInteger(document.invoice) && document.invoice > 0 && 'invoice/' + document.invoice
      : /^[a-f0-9-]{36}$/i.test(document.correction) && 'correction/' + document.correction;
    if (!path) return refuse();
    return this.http.get(root + path + '/pdf', { ...this.options(grant), responseType:'blob' }).pipe(timeout(30000));
  }
  recovery(grant:OrderGrant) { return this.request<CheckoutView>('GET','recovery',grant); }
  resume(grant:OrderGrant) { return this.request<CheckoutView>('POST','recovery/resume',grant,{}); }
  cancel(grant:OrderGrant,attemptId:string) {
    return this.request<CheckoutView>('POST','recovery/cancel',grant,{attemptId});
  }
  confirm(grant:OrderGrant,view:CheckoutView) {
    const {attemptId,totalMinor,shippingQuoteId,financialHash,currency}=view;
    return this.request<CheckoutView>('POST','recovery/confirmation',grant,
      {attemptId,totalMinor,shippingQuoteId,financialHash,currency});
  }
}
