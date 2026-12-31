import { ChangeDetectionStrategy, Component, HostListener, OnDestroy, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { Observable, Subscription, take, timer } from 'rxjs';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { AccountService } from 'src/app/core/services/account.service';
import { OrderTotalsComponent } from 'src/app/shared/components/order-totals/order-totals.component';
import { LOCAL_STORAGE_KEYS } from 'src/app/shared/constants/auth';
import type { CheckoutView } from 'src/app/shared/models/checkout';
import type { IUser } from 'src/app/shared/models/user';
import { samePurchase, validMoney } from '../../checkout/guest/guest-purchase';
import { GuestDocument, GuestOrderApi, OrderAction, OrderDetail, OrderGrant, orderPilot } from './guest-order-api';
import { GuestOrderDetailComponent } from './guest-order-detail.component';

@Component({
  selector:'app-guest-order', imports:[MatButtonModule,RouterLink,TranslatePipe,GuestOrderDetailComponent,OrderTotalsComponent],
  templateUrl:'./guest-order.component.html', styleUrl:'./guest-order.component.scss',
  changeDetection:ChangeDetectionStrategy.OnPush
})
export class GuestOrderComponent implements OnDestroy {
  private readonly api = inject(GuestOrderApi);
  private readonly channel = typeof BroadcastChannel === 'function' && orderPilot()
    ? new BroadcastChannel('lilishop.guest-order.invalidate') : undefined;
  private generation = 0;
  private active?: Subscription;
  private expiry?: Subscription;
  private poll?: Subscription;
  private downloadUrl?: string;
  private linkCommand?:string;
  private account?:IUser | null;
  private linkUser?:IUser;

  readonly labels = TranslationKeys.GuestOrder;
  readonly guest = TranslationKeys.Checkout.Guest;
  readonly payment = TranslationKeys.Checkout.Payment;
  readonly pilot = orderPilot();
  readonly signedIn = signal(false);
  readonly mayLink = signal(false);
  readonly busy = signal(false);
  readonly message = signal('');
  readonly problem = signal('');
  readonly grant = signal<OrderGrant|null>(null);
  readonly detail = signal<OrderDetail|null>(null);
  readonly checkout = signal<CheckoutView|null>(null);
  readonly action = signal<OrderAction|null>(null);
  readonly linking = signal<'password'|'code'|null>(null);
  readonly accountLabel = signal('');
  readonly resend = signal(false);
  readonly consent = signal(false);
  readonly linked = signal(false);
  readonly receipt = signal('');

  constructor() {
    inject(AccountService).currentUser$.pipe(takeUntilDestroyed()).subscribe(user=>{
      if (this.account?.token !== user?.token || this.account?.id !== user?.id ||
          this.account?.email !== user?.email || this.account?.role !== user?.role ||
          this.account?.emailConfirmed !== user?.emailConfirmed) this.clear();
      this.account=user;
      this.signedIn.set(!!user?.token);
      this.mayLink.set(!!user?.token && user.role==='Standard' && user.emailConfirmed===true);
    });
    if (this.channel) this.channel.onmessage=()=>this.clear(this.labels.Expired);
  }

  @HostListener('window:storage',['$event'])
  storage(event:StorageEvent) {
    if (event.key===null || event.key===LOCAL_STORAGE_KEYS.AUTH_TOKEN) {
      this.clear();
      this.account=null;
      this.signedIn.set(false);
      this.mayLink.set(false);
    }
  }
  @HostListener('window:pagehide')
  leave() { this.clear(); }
  ngOnDestroy() { this.clear(); this.channel?.close(); }

  private releaseFile() {
    if (this.downloadUrl) URL.revokeObjectURL(this.downloadUrl);
    this.downloadUrl=undefined;
  }
  private clear(problem='') {
    this.generation++;
    this.active?.unsubscribe();
    this.expiry?.unsubscribe();
    this.poll?.unsubscribe();
    this.releaseFile();
    this.busy.set(false);
    this.grant.set(null);
    this.detail.set(null);
    this.checkout.set(null);
    this.action.set(null);
    this.linkUser=undefined;
    this.linkCommand=undefined;
    this.linking.set(null);
    this.accountLabel.set('');
    this.consent.set(false);
    this.message.set('');
    this.receipt.set('');
    this.linked.set(false);
    this.resend.set(false);
    this.problem.set(problem);
  }
  private run<T>(request:Observable<T>, success:(value:T)=>void, mutation=false) {
    if (this.busy() || !this.pilot) return;
    this.poll?.unsubscribe();
    const generation=++this.generation;
    this.busy.set(true);
    this.problem.set('');
    const task=request.pipe(take(1)).subscribe({
      next:value=>{
        if (generation!==this.generation) return;
        this.busy.set(false);
        success(value);
      },
      error:error=>{
        if (generation!==this.generation) return;
        this.busy.set(false);
        if (error?.status===422 && error.error?.code==='guest_code_invalid') {
          this.problem.set(this.labels.Invalid);
          return;
        }
        if (error?.status===429) { this.problem.set(this.guest.Limit); return; }
        // Never repeat an uncertain command automatically. A fresh read may reveal a committed effect.
        const lost = !error?.status || error.status===408 || error.status>=500;
        this.clear(lost ? mutation ? this.labels.Uncertain : this.labels.Unavailable :
          [401,403].includes(error.status) ? this.labels.Expired : this.labels.Invalid);
      }
    });
    if (generation===this.generation) this.active=task;
  }

  private bind(grant:OrderGrant, rotated=false) {
    this.expiry?.unsubscribe();
    if (grant.scope!=='None') {
      const remaining=grant.expiresInSeconds;
      if (!grant.csrf || !remaining || !Number.isSafeInteger(remaining) || remaining<=0 ||
          (grant.scope==='Read' && (!Number.isSafeInteger(grant.orderId) || !grant.orderId))) {
        this.clear(this.labels.Expired);
        return false;
      }
      this.expiry=timer(Math.min(remaining,3600)*1000).subscribe(()=>this.clear(this.labels.Expired));
    }
    if (rotated) this.channel?.postMessage('changed');
    this.grant.set(grant);
    return true;
  }
  // With both cookies present, opening the guest view is an explicit action.
  // An account token is attached only after the separate link choice below.
  begin() {
    if (this.busy()) return;
    this.clear();
    this.run(this.api.inspect(),grant=>this.open(grant));
  }
  private open(grant:OrderGrant,rotated=false) {
    if (!this.bind(grant,rotated)) return;
    if (grant.scope==='Read' && grant.canRead) this.read(grant);
    else if (grant.scope==='Recovery' && grant.canRecover) this.recover(grant);
    else if (!grant.canRecover && !grant.canRead || !['None','Challenge'].includes(grant.scope))
      this.problem.set(this.labels.Unavailable);
  }
  private read(grant:OrderGrant) {
    this.run(this.api.detail(grant),detail=>{
      if (detail?.order?.id!==grant.orderId || !Array.isArray(detail.cases?.cases) ||
          !Array.isArray(detail.workflow?.lines) || !Array.isArray(detail.returns?.cases) ||
          !Array.isArray(detail.refunds) || !Array.isArray(detail.corrections) ||
          (detail.invoice && detail.invoice.orderId!==grant.orderId) ||
          [...detail.cases.cases,...detail.returns.cases].some(c=>c.orderId && c.orderId!==grant.orderId)) {
        this.clear(this.labels.Invalid);
        return;
      }
      this.detail.set(detail);
    });
  }
  end() {
    const current=this.grant();
    if (!current?.csrf || this.busy()) return;
    this.clear();
    this.channel?.postMessage('changed');
    this.run(this.api.end(current),()=>this.message.set(this.labels.Ended),true);
  }
  send(reference:HTMLInputElement,email:HTMLInputElement) {
    const current=this.grant();
    if (!current || !['None','Challenge'].includes(current.scope) || !email.validity.valid ||
        !reference.value.trim() || this.busy()) return;
    const request=this.api.challenge(current,reference.value.trim(),email.value.trim());
    reference.value=email.value='';
    this.run(request,next=>{
      if (next.scope!=='Challenge') return this.clear(this.labels.Invalid);
      this.resend.set(false);
      this.bind(next,true);
    },true);
  }

  prepare(action:OrderAction) {
    const grant=this.grant();
    if (!grant?.canAct || grant.scope!=='Read' || grant.orderId!==action.orderId ||
        this.detail()?.order.id!==action.orderId || this.busy()) return;
    this.message.set('');
    this.receipt.set('');
    this.run(this.api.elevate(grant,action),next=>{
      if (next.scope!=='Read' || next.orderId!==grant.orderId || !this.bind(next,true)) return this.clear(this.labels.Expired);
      this.action.set(action);
      this.detail.set(null);
    },true);
  }

  beginLink() {
    const user=this.account, current=this.grant();
    if (!current?.canLink || current.scope!=='Read' || !user?.token || !this.mayLink() ||
        this.detail()?.order.id!==current.orderId || this.busy()) return;
    this.run(this.api.inspect(user.token),grant=>{
      if (this.account!==user || !grant.canLink || grant.scope!=='Read' || grant.orderId!==current.orderId ||
          grant.csrf!==current.csrf || !this.bind(grant)) return this.clear(this.labels.Expired);
      this.linkUser=user;
      this.accountLabel.set(user.email);
      this.linking.set('password');
      this.detail.set(null);
      this.receipt.set('');
      this.message.set('');
    });
  }
  reauthenticate(password:HTMLInputElement,mfa:HTMLInputElement,consent:boolean) {
    const current=this.grant(), user=this.linkUser;
    if (!current?.canLink || !user || user!==this.account || !consent || !password.value ||
        this.linking()!=='password' || this.busy()) return;
    const commandId=crypto.randomUUID();
    const request=this.api.linkChallenge(current,user.token,{password:password.value,
      ...(mfa.value.trim()?{twoFactorCode:mfa.value.trim()}:{}),commandId,consent:true});
    password.value=mfa.value='';
    this.run(request,grant=>{
      if (user!==this.account || !grant.canLink || grant.scope!=='Read' || grant.orderId!==current.orderId ||
          !this.bind(grant,true)) return this.clear(this.labels.Expired);
      this.linkCommand=commandId;
      this.linking.set('code');
    },true);
  }
  verify(field:HTMLInputElement) {
    const current=this.grant(), code=field.value.trim(), request=this.action(), command=this.linkCommand;
    if (this.busy() || !current?.csrf || !/^\d{8}$/.test(code)) return;
    field.value='';
    if (this.linking()==='code') {
      if (!command || !this.linkUser || this.linkUser!==this.account || !current.canLink) return this.clear(this.labels.Expired);
      this.run(this.api.link(current,this.linkUser.token,command,code),result=>{
        if (!result?.linked) return this.clear(this.labels.Uncertain);
        this.clear();
        this.channel?.postMessage('changed');
        this.linked.set(true);
      },true);
    } else if (request && current.canAct && current.orderId===request.orderId) {
      this.run(this.api.submit(current,request,code),receipt=>{
        this.clear();
        this.channel?.postMessage('changed');
        this.message.set(this.labels.RequestReceived);
        this.receipt.set(receipt?.reference ?? '');
        this.run(this.api.inspect(),grant=>this.open(grant));
      },true);
    } else if (current.scope==='Challenge') {
      this.run(this.api.verify(current,code),grant=>this.open(grant,true),true);
    }
  }

  download(documentRef:GuestDocument) {
    const grant=this.grant(), data=this.detail();
    if (!grant?.canRead || !data || this.busy() || grant.orderId!==data.order.id) return;
    if ('invoice' in documentRef ? !data.invoicePdfReady || data.invoice?.id!==documentRef.invoice :
      !data.corrections.some(c=>c.id===documentRef.correction && c.pdfState==='Archived')) return;
    this.releaseFile();
    this.run(this.api.document(grant,documentRef),blob=>{
      if (blob?.type!=='application/pdf' || !blob.size) return this.clear(this.labels.Invalid);
      const url=this.downloadUrl=URL.createObjectURL(blob);
      const link=document.createElement('a');
      link.href=url;
      link.download='invoice' in documentRef ? 'invoice.pdf' : 'correction.pdf';
      link.click();
      setTimeout(()=>{if (url===this.downloadUrl) this.releaseFile();},1000);
    });
  }

  private recover(grant:OrderGrant,remaining=30) {
    this.run(this.api.recovery(grant),view=>this.status(grant,view,remaining));
  }
  private status(grant:OrderGrant,view:CheckoutView,remaining=30) {
    const previous=this.checkout();
    if (!view?.id || !view.attemptId || !view.shippingQuoteId || view.paymentProfile ||
        !validMoney(view) || (previous && !samePurchase(previous,view))) return this.clear(this.labels.Invalid);
    this.consent.set(false);
    this.checkout.set(view);
    if (remaining>0 && ['Verifying','Preparing','CancelPending'].includes(view.state))
      this.poll=timer(2000).subscribe(()=>this.recover(grant,remaining-1));
  }
  recoverAction(cancel=false) {
    const grant=this.grant(),view=this.checkout();
    if (!grant?.canRecover || grant.scope!=='Recovery' || this.busy() || !view ||
        !['Ready','Preparing','Expired'].includes(view.state)) return;
    if (cancel) this.run(this.api.cancel(grant,view.attemptId),next=>this.status(grant,next),true);
    else if (view.state!=='Expired' && this.consent() && Date.parse(view.expiresAt)>Date.now()) {
      this.consent.set(false);
      const request=view.state==='Ready' ? this.api.confirm(grant,view) : this.api.resume(grant);
      this.run(request,next=>this.status(grant,next),true);
    }
  }
}
