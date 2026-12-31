import { AccountService } from 'src/app/core/services/account.service';
import { forgetReturn, returnCheckout } from 'src/app/core/helpers/stripe-utils';
import { identityChanged } from 'src/app/core/services/workflow.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FulfillmentService } from 'src/app/core/services/fulfillment.service';
import { CustomerProcessing } from 'src/app/shared/models/fulfillment';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { fulfillmentText } from 'src/app/core/i18n/fulfillment-text';
import { MatButtonModule } from '@angular/material/button';
import { ChangeDetectionStrategy, Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { concat, exhaustMap, of, Subscription, take, takeWhile, timeout, timer } from 'rxjs';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { CheckoutView } from 'src/app/shared/models/checkout';

@Component({selector:'app-checkout-success',templateUrl:'./checkout-success.component.html',
  styleUrls:['./checkout-success.component.scss'],changeDetection:ChangeDetectionStrategy.OnPush,
  standalone:true,imports:[RouterModule,MatButtonModule]})
export class CheckoutSuccessComponent implements OnInit,OnDestroy {
  readonly checkout=signal<CheckoutView|null>(null);
  private translation = inject(TranslationService);
  private fulfillment = inject(FulfillmentService);
  readonly processing = signal<CustomerProcessing|null>(null);
  readonly processingError = signal(false);
  readonly message = signal(this.t('Checking'));
  private processingSubscription?: Subscription;
  t(name: string): string { return fulfillmentText(this.translation, name); }
  private route=inject(ActivatedRoute);
  private service=inject(CheckoutService);
  private subscription?:Subscription;
  readonly cancelling = signal(false);
  private routeSubscription?:Subscription;
  label(key:string) { return operationsText(this.translation,key); }
  private invalidated = false;
  private checkoutId(): string | null {
    return this.route.snapshot.data?.['paymentReturn'] ? returnCheckout() :
      this.route.snapshot.queryParamMap.get('checkout');
  }
  constructor() {
    identityChanged(inject(AccountService)).pipe(takeUntilDestroyed()).subscribe(()=>{
      this.invalidated = true;
      forgetReturn();
      this.routeSubscription?.unsubscribe();
      this.subscription?.unsubscribe();
      this.processingSubscription?.unsubscribe();
      this.checkout.set(null);
      this.processing.set(null);
      this.cancelling.set(false);
      this.message.set(this.t('StatusUnavailable'));
    });
  }
  ngOnInit():void {
    if (this.route.queryParamMap) this.routeSubscription = this.route.queryParamMap.subscribe(()=>this.refresh());
    else this.refresh();
  }
  cancel(dialog:HTMLDialogElement) {
    dialog.close();
    const view = this.checkout();
    if (!view?.canRequestCancellation || this.cancelling() ||
      view.id !== this.checkoutId()) return;
    this.cancelling.set(true);
    this.subscription?.unsubscribe();
    this.subscription = this.service.cancelOrderCheckout(view.id).subscribe({
      next:()=>this.refresh(),
      error:()=>{this.checkout.set(null);this.cancelling.set(false);this.message.set(this.label('FlowCheckAgain'));}
    });
  }
  refresh():void {
    if (this.invalidated) return;
    this.subscription?.unsubscribe();
    this.cancelling.set(false);
    this.checkout.set(null); this.processing.set(null); this.processingError.set(false);
    this.processingSubscription?.unsubscribe();
    const id=this.checkoutId();
    if(!id) { this.message.set(this.t('MissingCheckout')); return; }
    this.subscription?.unsubscribe();
    const status = this.route.snapshot.data?.['paymentReturn']
      ? concat(of(0), timer(2000, 2000)).pipe(take(61), exhaustMap(() => this.service.status(id).pipe(timeout(15000))),
          takeWhile(view => view.id === id && ['Preparing','Ready','Verifying','CancelPending'].includes(view.state), true))
      : this.service.status(id);
    this.subscription=status.subscribe({next:view=>{
      if (view.id !== id) { this.message.set(this.t('StatusUnavailable')); return; }
      this.checkout.set(view);
      this.message.set(view.state === 'CancelPending' ? operationsText(this.translation, 'CasePending') :
        view.state === 'Cancelled' ? operationsText(this.translation, 'CaseRetired') : this.t(view.state==='PaymentVerified' ? 'PaymentReceived' : view.state==='ReviewRequired' ? 'PaymentReview' : 'Unverified'));
      if (view.state === 'PaymentVerified' && view.orderId) {
        // Refresh server-owned progress automatically; stop on completion/review or after two minutes.
        this.processingSubscription = concat(of(0), timer(1000, 1000)).pipe(
          take(121), exhaustMap(() => this.fulfillment.status(view.orderId!)),
          takeWhile(progress => progress.processing !== 'ReviewRequired'
            && !(progress.processing === 'Complete' && progress.email !== 'Pending'), true)
        ).subscribe({
          next: progress => this.processing.set(progress), error: () => this.processingError.set(true)
        });
      }
    },error:()=>this.message.set(this.t('StatusUnavailable'))});
  }
  ngOnDestroy():void { this.routeSubscription?.unsubscribe(); this.subscription?.unsubscribe(); this.processingSubscription?.unsubscribe(); }
}
