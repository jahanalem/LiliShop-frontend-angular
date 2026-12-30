import { TranslationService } from 'src/app/core/i18n/translation.service';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { TextInputComponent } from 'src/app/shared/components/text-input/text-input.component';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { Stripe, StripeCardCvcElement, StripeCardExpiryElement, StripeCardNumberElement, StripeElementStyle } from '@stripe/stripe-js';
import { AfterViewInit, ChangeDetectionStrategy, Component, computed, DOCUMENT, effect, ElementRef, inject, Injector, input, OnDestroy, OnInit, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { lastValueFrom, Subscription, timer, exhaustMap, take, filter, timeout, switchMap, map, of, tap } from 'rxjs';
import { CheckoutView } from 'src/app/shared/models/checkout';
import { CheckoutShipping } from '../checkout-shipping';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { getStripeInstance } from 'src/app/core/helpers/stripe-utils';
import { NotificationService } from 'src/app/core/services/notification.service';
import { ThemeService } from 'src/app/core/services/theme.service';
import { type CheckoutForm } from '../checkout.component';
import { CdkStepperModule } from '@angular/cdk/stepper';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';

@Component({
  selector: 'app-checkout-payment',
  templateUrl: './checkout-payment.component.html',
  styleUrls: ['./checkout-payment.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [TranslatePipe, TextInputComponent, MatButtonModule, MatIconModule, MatCardModule, CdkStepperModule]
})
export class CheckoutPaymentComponent implements AfterViewInit, OnDestroy, OnInit {
  protected readonly TranslationKeys = TranslationKeys;
  private readonly i18n = inject(TranslationService);
  protected cancellationText(key: string) { return operationsText(this.i18n, key); }

  checkoutForm = input.required<CheckoutForm>();

  readonly cardNumberElement = viewChild.required<ElementRef>('cardNumber');
  readonly cardExpiryElement = viewChild.required<ElementRef>('cardExpiry');
  readonly cardCvcElement = viewChild.required<ElementRef>('cardCvc');

  stripe!: Stripe;
  cardNumber?: StripeCardNumberElement;
  cardExpiry?: StripeCardExpiryElement;
  cardCvc?: StripeCardCvcElement;
  cardErrors: any;

  cardHandler = this.onChange.bind(this);

  cardNumberValid = signal(false);
  cardExpiryValid = signal(false);
  cardCvcValid = signal(false);
  loading = signal(false);
  private readonly confirmationPending = signal(false);
  readonly checkout = signal<CheckoutView | null>(null);
  readonly statusMessage = signal('');
  readonly availability = signal<'checking' | 'paused' | 'unavailable' | 'ready'>('checking');
  readonly paymentForm = signal<'loading' | 'unavailable' | 'ready'>('loading');
  readonly paymentFieldsDisabled = computed(() => this.availability() !== 'ready' || this.paymentForm() !== 'ready');
  private differentCheckoutId?: string;
  readonly lookupFailed = signal(false);
  private retained?: Subscription;
  private polling?: Subscription;
  private availabilityRequest?: Subscription;
  private paymentFormRequest?: Subscription;
  private destroyed = false;

  ngOnInit(): void {
    const shipping = this.shipping;
    // Delivery must honor the same in-flight and verification locks as the Payment step.
    effect(() => {
      const current = this.checkout();
      shipping.cancellableId.set(!this.loading() && this.canCancel() ? current?.id ?? null : null);
      shipping.reviewedId.set(!this.loading() && !this.termsMismatch() && current?.state === 'ReviewRequired'
        && current.orderId ? current.id : null);
      shipping.startsPaused.set(this.availability() === 'paused');
    }, { injector: this.injector });
    this.retained = shipping.restoredStatus$.subscribe({
      next: view => {
        if (view) {
          this.acceptStatus(view);
          if (['Preparing', 'Ready', 'Verifying', 'CancelPending'].includes(view.state)) this.pollStatus(view.id);
        } else if (this.checkout()?.state === 'ReviewRequired' && shipping.separateFrom()?.id === this.checkout()?.id) {
          this.polling?.unsubscribe();
          this.checkout.set(null);
          this.confirmationPending.set(false);
          this.statusMessage.set('');
          this.cardNumber?.clear();
          this.cardExpiry?.clear();
          this.cardCvc?.clear();
          this.cardNumberValid.set(false);
          this.cardExpiryValid.set(false);
          this.cardCvcValid.set(false);
          this.cardErrors = null;
          if (this.paymentFieldsDisabled()) this.checkAvailability();
        } else if (this.checkout() && !this.paymentBlocked()) {
          this.polling?.unsubscribe();
          this.checkout.set(null);
          this.statusMessage.set('');
        }
      },
      error: () => this.statusMessage.set('Your saved payment status is unavailable. Please retry; your checkout identity is retained.')
    });
  }

  private checkoutService = inject(CheckoutService);
  private readonly shipping = inject(CheckoutShipping);
  private readonly termsMismatch = signal(false);
  public notificationService = inject(NotificationService);
  private router = inject(Router);
  private themeService = inject(ThemeService);
  private injector = inject(Injector);
  private document = inject(DOCUMENT);

  ngOnDestroy(): void {
    this.destroyed = true;
    this.availabilityRequest?.unsubscribe();
    this.paymentFormRequest?.unsubscribe();
    this.retained?.unsubscribe();
    this.polling?.unsubscribe();
    this.destroyCardElements();
  }

  private destroyCardElements(): void {
    for (const element of [this.cardNumber, this.cardExpiry, this.cardCvc]) {
      try {
        element?.destroy();
      } catch (error) {
        console.error('Error during payment form cleanup:', error);
      }
    }
    this.cardNumber = undefined;
    this.cardExpiry = undefined;
    this.cardCvc = undefined;
  }

  ngAfterViewInit(): void {
    this.checkAvailability();
  }

  checkAvailability(): void {
    if (this.destroyed || this.loading()) return;
    if (!this.availabilityRequest || this.availabilityRequest.closed) {
      this.availability.set('checking');
      this.availabilityRequest = this.checkoutService.availability().pipe(
        timeout({ first: 30000 }),
        take(1)
      ).subscribe({
        next: result => this.availability.set(result?.canStart === true ? 'ready' : 'paused'),
        error: () => this.availability.set('unavailable')
      });
    }
    this.loadPaymentForm();
  }

  private loadPaymentForm(): void {
    if (this.paymentForm() === 'ready' || (this.paymentFormRequest && !this.paymentFormRequest.closed)) return;

    this.paymentForm.set('loading');
    this.paymentFormRequest = this.checkoutService.paymentConfiguration().pipe(
      switchMap(config => {
        const key = config?.publishableKey;
        if (typeof key !== 'string' || !/^pk_test_[A-Za-z0-9]+$/.test(key)) throw new Error('Payment form configuration unavailable');
        return typeof window.Stripe === 'function' ? of(key)
          : timer(0, 100).pipe(filter(() => typeof window.Stripe === 'function'), take(1), map(() => key));
      }),
      timeout({ first: 30000 }),
      take(1),
      tap(key => this.mountCardElements(key))
    ).subscribe({
      next: () => this.paymentForm.set('ready'),
      error: () => {
        this.destroyCardElements();
        this.paymentForm.set('unavailable');
      }
    });
  }

  private mountCardElements(publishableKey: string): void {
    if (this.destroyed) return;
    this.stripe = getStripeInstance(publishableKey);
    const elements = this.stripe.elements();
    const options = { style: this.buildStripeElementStyle(), disabled: this.availability() !== 'ready' };

    this.cardNumber = elements.create('cardNumber', options);
    this.cardNumber.mount(this.cardNumberElement().nativeElement);
    this.cardNumber.on('change', this.cardHandler);

    this.cardExpiry = elements.create('cardExpiry', options);
    this.cardExpiry.mount(this.cardExpiryElement().nativeElement);
    this.cardExpiry.on('change', this.cardHandler);

    this.cardCvc = elements.create('cardCvc', options);
    this.cardCvc.mount(this.cardCvcElement().nativeElement);
    this.cardCvc.on('change', this.cardHandler);

    // Stripe Elements have their own focus and disabled state inside the iframe.
    // Send resolved theme colors and availability to the mounted fields.
    effect(() => {
      this.themeService.theme();
      const nextOptions = { style: this.buildStripeElementStyle(), disabled: this.paymentFieldsDisabled() };
      this.cardNumber?.update(nextOptions);
      this.cardExpiry?.update(nextOptions);
      this.cardCvc?.update(nextOptions);
    }, { injector: this.injector });
  }

  /**
   * Builds a Stripe Elements style object from the active theme. Stripe's
   * iframe can't see our design tokens, and reading a custom property via
   * getComputedStyle returns the literal light-dark(...) expression, so each
   * color is resolved to a concrete value through a hidden probe element.
   */
  private buildStripeElementStyle(): StripeElementStyle {
    const text = this.resolveThemeColor('--ls-text', '#181c2a');
    const placeholder = this.resolveThemeColor('--ls-text-faint', '#676e85');
    const danger = this.resolveThemeColor('--ls-danger', '#ba1a1a');

    return {
      base: {
        color: text,
        iconColor: text,
        fontFamily: '"Inter", Roboto, "Helvetica Neue", system-ui, sans-serif',
        fontSize: '16px',
        '::placeholder': { color: placeholder },
      },
      invalid: {
        color: danger,
        iconColor: danger,
      },
    };
  }

  private resolveThemeColor(variable: string, fallback: string): string {
    const probe = this.document.createElement('span');
    probe.style.color = `var(${variable})`;
    probe.style.position = 'absolute';
    probe.style.opacity = '0';
    probe.style.pointerEvents = 'none';
    this.document.body.appendChild(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved || fallback;
  }

  async submitOrder(): Promise<void> {
    const card = this.cardNumber;
    if (!card || this.destroyed || this.isActivatedSubmitButton()) {
      return;
    }

    this.loading.set(true);
    this.lookupFailed.set(false);
    try {
      const selected = this.shipping.input();
      if (!selected || !this.shipping.isCurrent(selected, this.checkoutForm().address().value())) {
        this.statusMessage.set('Review the current shipping quote before submitting.');
        return;
      }

      const prepared = await lastValueFrom(this.checkoutService.prepareCheckout(selected, this.shipping.separateFrom()));

      // Polling can observe a protected state before an earlier request returns.
      if (this.destroyed || this.submissionBlocked()) return;
      this.differentCheckoutId = undefined;
      this.acceptStatus(prepared);
      const current = this.shipping.isCurrent(selected, this.checkoutForm().address().value());
      this.shipping.remember(selected, prepared);
      if (prepared.state !== 'Ready') {
        if (prepared.state === 'Preparing' || prepared.state === 'Verifying')
          this.pollStatus(prepared.id);
        return;
      }

      if (!current) {
        this.statusMessage.set('Your saved checkout changed. Review the saved purchase before paying.');
        return;
      }

      const confirmation = await lastValueFrom(this.checkoutService.confirmation(prepared.id));

      if (this.destroyed || this.submissionBlocked()) return;
      this.acceptStatus(confirmation.checkout);

      if (confirmation.checkout.state !== 'Ready' || !confirmation.clientSecret || this.submissionBlocked()) {
        if (confirmation.checkout.state === 'Verifying') this.pollStatus(prepared.id);
        return;
      }

      if (!this.shipping.isCurrent(selected, this.checkoutForm().address().value())) {
        this.statusMessage.set('Your saved checkout changed. Review the saved purchase before paying.');
        return;
      }

      const result = await this.stripe.confirmCardPayment(confirmation.clientSecret, {
        payment_method: {
          card,
          billing_details: { name: this.checkoutForm().payment.nameOnCard().value() }
        }
      });

      if (this.destroyed || this.submissionBlocked()) return;
      if (result.error) {
        this.notificationService.showError(result.error.message ?? 'Payment confirmation could not be completed.');
      }
      if (!result.error && ['succeeded', 'processing'].includes(result.paymentIntent?.status ?? '')) {
        this.confirmationPending.set(true);
      }
      
      // A browser callback, including success, cannot release an order. Read signed server verification.
      this.statusMessage.set('Checking payment status. You can safely reload this page.');
      this.pollStatus(prepared.id);
    } catch (error: any) {
      if (this.destroyed || this.submissionBlocked()) return;
      const code = error?.error?.code;
      if (code === 'shipping_terms_mismatch') {
        this.termsMismatch.set(true);
        this.polling?.unsubscribe();
        if (error.savedCheckout) this.checkout.set(error.savedCheckout);
        this.statusMessage.set('The saved shipping terms differ. Contact support before paying.');
        return;
      }
      if (['shipping_quote_expired', 'shipping_quote_outdated', 'shipping_quote_required',
           'shipping_quotes_unavailable', 'shipping_quote_consumed', 'quoted_checkout_unavailable'].includes(code)) {
        this.lookupFailed.set(true);
        this.shipping.reloadPlan();
        this.statusMessage.set('Return to Delivery and review the current shipping quote.');
        return;
      }
      if (code === 'checkout_input_changed') {
        this.shipping.reloadPlan();
        const saved: CheckoutView | undefined = error.savedCheckout;
        if (saved && this.acceptStatus(saved) && ['Preparing', 'Ready', 'Verifying', 'CancelPending'].includes(saved.state)) {
          this.pollStatus(saved.id);
        }
        if (this.submissionBlocked()) return;
        const current = this.checkout();
        this.differentCheckoutId = current?.id;
        if (current) this.acceptStatus(current);
        else this.statusMessage.set('Your saved checkout changed. Reload this page to check its status.');
        return;
      }
      if (this.handlePause(code)) return;
      this.lookupFailed.set(code === 'checkout_lookup_unavailable');
      this.statusMessage.set(code === 'checkout_lookup_unavailable'
        ? 'We could not check the earlier order. Retry Submit order when connected.'
        : 'Payment status is uncertain. Retry the saved checkout; do not start another payment.');
    } finally { this.loading.set(false); }
  }

  private handlePause(code?: string): boolean {
    if (code !== 'checkout_paused' && code !== 'fulfillment_release_not_ready') return false;
    this.availability.set('paused');
    return true;
  }

  private pollStatus(id: string): void {
    this.polling?.unsubscribe();
    this.polling = timer(0, 2000).pipe(take(61), exhaustMap(() => this.checkoutService.status(id))).subscribe({
      next: view => this.acceptStatus(view),
      error: () => this.statusMessage.set('Payment status is unavailable. Your saved checkout is retained; please check again.')
    });
  }
  private acceptStatus(view: CheckoutView): boolean {
    const previous = this.checkout();
    if (previous?.id === view.id && (previous.state === 'PaymentVerified' ||
        (previous.state === 'ReviewRequired' && view.state !== 'PaymentVerified'))) return false;
    if (previous?.id === view.id && (previous.state === 'Cancelled' ||
        previous.state === 'CancelPending' && ['Preparing', 'Ready'].includes(view.state))) return false;
    this.checkout.set(view);
    if (view.state === 'Cancelled' && previous?.state === 'CancelPending') this.shipping.reloadPlan();
    // A delayed webhook can leave the saved checkout Ready while the provider is already processing.
    if (view.state === 'Verifying') this.confirmationPending.set(true);
    this.shipping.updateStatus(this.confirmationPending() && view.state === 'Ready'
      ? { ...view, state: 'Verifying' } : view);
    const messages: Record<CheckoutView['state'], string> = {
      Preparing: 'Preparing your saved checkout. Please check again shortly.', Ready: this.confirmationPending()
        ? 'Waiting for server confirmation. Check the saved payment status before paying again.'
        : 'Your checkout details are saved.',
      Verifying: 'Checking payment status. Please wait before trying again.', PaymentVerified: 'Payment received. Your order is awaiting processing.',
      ReviewRequired: 'Your payment needs review. Please contact support before paying again.',
      CancelPending: this.cancellationText('CasePending'),
      Expired: 'This checkout has expired. Check its payment status before starting another.', Cancelled: this.cancellationText('CaseRetired')
    };
    const different = view.id === this.differentCheckoutId && !this.confirmationPending()
      && (view.state === 'Ready' || view.state === 'Preparing');
    this.statusMessage.set(different
      ? 'A different checkout is open. Check the saved total before cancelling it to use this basket.'
      : messages[view.state]);
    if (['PaymentVerified', 'ReviewRequired', 'Expired', 'Cancelled'].includes(view.state)) this.polling?.unsubscribe();
    if (view.state === 'PaymentVerified') this.router.navigate(['checkout/success'], { queryParams: { checkout: view.id } });
    return true;
  }
  async resumeSavedCheckout(): Promise<void> {
    if (this.loading() || this.destroyed) return;
    this.loading.set(true);
    try {
      const current = this.checkout();
      if (!current) {
        // Resolve an uncertain quoted start using its saved terms, even after offer expiry.
        this.shipping.reloadPlan();
        return;
      }
      // While paused or checking, recovery may read status but must never replay a start.
      const readOnly = this.paymentBlocked() || this.paymentFieldsDisabled();
      const view = await lastValueFrom(readOnly
        ? this.checkoutService.status(current.id)
        : this.checkoutService.resumeSavedCheckout(current.id));
      if (view && !this.destroyed && this.acceptStatus(view)) {
        if (['Preparing', 'Ready', 'Verifying', 'CancelPending'].includes(view.state)) this.pollStatus(view.id);
      }
    }
    catch (error: any) {
      if (!this.destroyed && !this.handlePause(error?.error?.code)) {
        this.statusMessage.set('The saved checkout is unavailable. Its identity is retained; please check again.');
      }
    }
    finally { this.loading.set(false); }
  }
  private paymentBlocked(): boolean {
    return this.termsMismatch() || this.confirmationPending() || ['Verifying', 'CancelPending', 'ReviewRequired', 'PaymentVerified'].includes(this.checkout()?.state ?? '');
  }

  private submissionBlocked(): boolean {
    return this.paymentBlocked() || ['Expired', 'Cancelled'].includes(this.checkout()?.state ?? '');
  }

  canCancel(): boolean {
    return !this.paymentBlocked() && this.checkout()?.state !== 'Cancelled';
  }

  async cancelSavedCheckout(): Promise<void> {
    if (this.loading() || !this.canCancel()) return;
    this.loading.set(true);
    try {
      const view = await lastValueFrom(this.checkoutService.cancelSavedCheckout(this.checkout()?.id));
      if (view && !this.destroyed && this.acceptStatus(view)) {
        if (view.state === 'Cancelled') {
          this.checkout.set(null);
          this.shipping.reloadPlan();
        }
        if (view.state === 'Verifying' || view.state === 'CancelPending') this.pollStatus(view.id);
      }
    } catch { this.statusMessage.set(this.cancellationText('CaseCheck')); }
    finally { this.loading.set(false); }
  }

  onChange(event: any): void {
    this.cardErrors = event.error?.message || null;

    switch (event.elementType) {
      case 'cardNumber':
        this.cardNumberValid.set(event.complete);
        break;
      case 'cardExpiry':
        this.cardExpiryValid.set(event.complete);
        break;
      case 'cardCvc':
        this.cardCvcValid.set(event.complete);
        break;
    }
  }

  isActivatedSubmitButton(): boolean {
    return (
      !this.shipping.input() ||
      this.paymentFieldsDisabled() || this.loading() || this.submissionBlocked() ||
      this.checkoutForm().payment().invalid() ||
      !this.cardNumberValid() ||
      !this.cardExpiryValid() ||
      !this.cardCvcValid()
    );
  }
}
