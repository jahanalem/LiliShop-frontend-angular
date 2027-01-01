import { AccountService } from 'src/app/core/services/account.service';
import { identityChanged } from 'src/app/core/services/workflow.service';
import { cardTerms, DeferredCard, knownProfile } from './deferred-card';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { operationsText } from 'src/app/core/i18n/operations-text';
import { TextInputComponent } from 'src/app/shared/components/text-input/text-input.component';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import type { Stripe, StripeCardCvcElement, StripeCardExpiryElement, StripeCardNumberElement, StripeElementStyle } from '@stripe/stripe-js';
import { AfterViewInit, ChangeDetectionStrategy, Component, computed, DOCUMENT, effect, ElementRef, inject, Injector, input, OnDestroy, OnInit, signal, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { lastValueFrom, Subscription, timer, exhaustMap, take, filter, timeout, switchMap, map, of, tap, takeUntil, Subject } from 'rxjs';
import { CheckoutView, PaymentProfile } from 'src/app/shared/models/checkout';
import { sameBilling } from 'src/app/shared/models/purchase-address';
import { CheckoutShipping } from '../checkout-shipping';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { canUseStripe, forgetReturn, getStripeInstance, rememberReturn } from 'src/app/core/helpers/stripe-utils';
import { NotificationService } from 'src/app/core/services/notification.service';
import { ThemeService } from 'src/app/core/services/theme.service';
import { type CheckoutForm } from '../checkout.component';
import { CdkStepperModule } from '@angular/cdk/stepper';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';

// Preserve useful copy while a previous catalog version is still cached.
const paymentFallback = {
  "TestMode": "Stripe test mode — use test payment details only.",
  "BillingName": "Billing name",
  "PayPalHint": "If PayPal is available, you can approve the payment there or pay by card here. Check your saved status if approval is interrupted.",
  "PayPalInvalid": "Check your payment details and try again.",
  "WalletHint": "Wallets appear only when available. You can also pay by card.",
  "WalletClosed": "Payment was interrupted. Check the saved status before trying again.",
  "Invalid": "Check your card details and try again.",
  "Failed": "Card confirmation failed. Check the saved status before retrying.",
  "Changed": "Your checkout changed. Review the saved purchase before paying.",
  "Review": "Your payment needs review. Please contact support before paying again.",
  "Loading": "Loading payment form…",
  "Unavailable": "Payment form is temporarily unavailable. Check your connection and payment cookie consent, then try again.",
  "Paused": "Checkout is temporarily unavailable.",
  "Check": "Check availability",
  "Status": "Check saved status",
  "Resume": "Resume saved checkout",
  "Waiting": "Waiting for server confirmation. Check the saved payment status before paying again.",
  "Checking": "Checking payment status. You can safely reload this page.",
  "Saved": "Your checkout details are saved.",
  "Uncertain": "Payment status is uncertain. Retry the saved checkout; do not start another payment.",
  "Total": "Saved total",
  "CheckingAvailability": "Checking payment availability…",
  "CheckFailed": "Could not check checkout availability. Please try again.",
  "Choose": "Review the current shipping quote before submitting.",
  "ReadFailed": "Payment status is unavailable. Your saved checkout is retained. Please check again."
};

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

  paymentText(key: keyof typeof paymentFallback): string {
    const name = TranslationKeys.Checkout.Payment[key];
    const value = this.i18n.translate(name);
    return value === name ? paymentFallback[key] : value;
  }
  checkoutForm = input.required<CheckoutForm>();

  readonly cardNumberElement = viewChild.required<ElementRef>('cardNumber');
  readonly cardExpiryElement = viewChild.required<ElementRef>('cardExpiry');
  readonly cardCvcElement = viewChild.required<ElementRef>('cardCvc');

  stripe?: Stripe;
  cardNumber?: StripeCardNumberElement;
  cardExpiry?: StripeCardExpiryElement;
  cardCvc?: StripeCardCvcElement;
  cardErrors: string | null = null;
  private readonly elementHost = viewChild.required<ElementRef<HTMLElement>>('paymentElement');
  readonly testMode = signal(false);
  readonly elementOrigin = signal<string | null>(null);
  private readonly offeredProfile = signal<PaymentProfile | undefined>(undefined);
  readonly walletOffered = computed(() => !!this.currentTerms()?.presented);
  readonly payPalOffered = computed(() => this.currentTerms()?.presented === 'paypal-v1');
  readonly billingLabel = computed(() => this.payPalOffered()
    ? this.paymentText('BillingName') : this.i18n.translate(TranslationKeys.Checkout.NameOnCard));
  readonly elementComplete = signal(false);
  readonly elementError = signal('');
  private readonly invalidated = new Subject<void>();
  private identity?: Subscription;
  private account?: AccountService;
  private deferred?: DeferredCard;
  private readyTimeout?: ReturnType<typeof setTimeout>;
  private generation = 0;
  private selectionRevision = 0;
  private readonly currentTerms = computed(() => {
    if (!this.elementOrigin()) return null;
    return cardTerms(this.shipping.input(), this.shipping.saved()?.view, this.offeredProfile());
  }, { equal: (a, b) => a?.key === b?.key });

  cardHandler = this.onChange.bind(this);

  cardNumberValid = signal(false);
  cardExpiryValid = signal(false);
  cardCvcValid = signal(false);
  loading = signal(false);
  private readonly confirmationPending = signal(false);
  private reviewAttempt?: string;
  readonly checkout = signal<CheckoutView | null>(null);
  readonly statusMessage = signal('');
  readonly availability = signal<'checking' | 'paused' | 'unavailable' | 'ready'>('checking');
  readonly paymentForm = signal<'loading' | 'unavailable' | 'ready'>('loading');
  // A PayPal intent cannot be downgraded to a card-only intent on rollback.
  readonly protectedProfile = computed(() => {
    const profile = this.checkout()?.paymentProfile;
    return !!profile && (!this.elementOrigin() || !knownProfile(profile) ||
      (profile === 'paypal-v1' && (this.offeredProfile() !== profile || this.checkout()?.currency !== 'eur')));
  });
  readonly paymentFieldsDisabled = computed(() => this.availability() !== 'ready' ||
    this.paymentForm() !== 'ready' || this.protectedProfile());
  private differentCheckoutId?: string;
  readonly lookupFailed = signal(false);
  private retained?: Subscription;
  private polling?: Subscription;
  private availabilityRequest?: Subscription;
  private paymentFormRequest?: Subscription;
  private destroyed = false;

  ngOnInit(): void {
    const shipping = this.shipping;
    this.account = this.injector.get(AccountService);
    this.identity = identityChanged(this.account).subscribe(() => {
      this.dispose();
      forgetReturn();
      this.availability.set('unavailable');
      // The parent invalidates the plan and all form values in one transition.
      void this.router.navigate(['/orders'], { replaceUrl: true });
    });
    window.addEventListener('storage', this.onConsent);
    window.addEventListener('payment-consent-changed', this.onConsent);
    window.addEventListener('payment-script-failed', this.failForm);
    window.addEventListener('pagehide', this.onLeave);
    effect(() => {
      const origin = this.elementOrigin();
      const terms = this.currentTerms();
      if (origin) untracked(() => this.mountDeferred(terms));
    }, { injector: this.injector });
    effect(() => {
      const theme = this.themeService.theme();
      try {
        this.deferred?.elements.update({ appearance: { theme: theme === 'dark' ? 'night' : 'stripe' } });
      } catch { this.failForm(); }
    }, { injector: this.injector });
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
    this.dispose();
  }

  private dispose(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener('storage', this.onConsent);
    window.removeEventListener('payment-consent-changed', this.onConsent);
    window.removeEventListener('payment-script-failed', this.failForm);
    window.removeEventListener('pagehide', this.onLeave);
    this.identity?.unsubscribe();
    this.invalidated.next();
    this.invalidated.complete();
    this.availabilityRequest?.unsubscribe();
    this.paymentFormRequest?.unsubscribe();
    this.retained?.unsubscribe();
    this.polling?.unsubscribe();
    this.checkout.set(null);
    this.statusMessage.set('');
    this.reviewAttempt = undefined;
    this.differentCheckoutId = undefined;
    this.confirmationPending.set(false);
    this.termsMismatch.set(false);
    this.lookupFailed.set(false);
    this.destroyCardElements();
  }

  private ownerChanged(): boolean {
    return this.destroyed || this.account?.isSessionCurrent?.() === false;
  }

  private readonly onLeave = () => this.failForm();
  private readonly onConsent = () => {
    if (!window.paymentConsent?.()) this.failForm();
  };

  private readonly failForm = () => {
    this.paymentFormRequest?.unsubscribe();
    this.destroyCardElements();
    this.paymentForm.set('unavailable');
  };

  private resetDeferred(): void {
    this.generation++;
    clearTimeout(this.readyTimeout);
    const old = this.deferred;
    this.deferred = undefined;
    old?.destroy();
    this.elementComplete.set(false);
    this.elementError.set('');
  }

  private mountDeferred(terms: ReturnType<typeof cardTerms>): void {
    this.resetDeferred();
    if (this.destroyed || !this.elementOrigin()) return;
    this.paymentForm.set('loading');
    if (!terms) {
      if (this.protectedProfile()) this.paymentForm.set('unavailable');
      return;
    }
    if (!this.stripe || !canUseStripe()) return this.failForm();
    try {
      const form = this.deferred = new DeferredCard(this.stripe, terms, this.document.documentElement.lang,
        this.themeService.theme() === 'dark');
      this.readyTimeout = setTimeout(this.failForm, 30000);
      form.field.on('ready', () => {
        if (form !== this.deferred) return;
        clearTimeout(this.readyTimeout);
        this.paymentForm.set('ready');
      });
      form.field.on('loaderror', () => { if (form === this.deferred) this.failForm(); });
      let selected: string | undefined;
      form.field.on('change', event => {
        if (form !== this.deferred) return;
        this.elementError.set('');
        const type = event.value.type;
        const profile = form.terms.presented;
        // A tab switch while validating or obtaining permission requires another
        // explicit submit. Never use a tab or provider-supplied address as proof.
        if (profile === 'paypal-v1' && type !== selected) {
          selected = type;
          this.selectionRevision++;
        }
        if (profile === 'paypal-v1' && !type && event.empty) {
          this.elementComplete.set(false);
          return;
        }
        if (type !== 'card' && !(type === 'paypal' && profile === 'paypal-v1') &&
            !(type === 'apple_pay' && (profile === 'apple-v1' || profile === 'both-v1')) &&
            !(type === 'google_pay' && (profile === 'google-v1' || profile === 'both-v1'))) return this.failForm();
        this.elementComplete.set(event.complete);
      });
      form.field.mount(this.elementHost().nativeElement);
    } catch { this.failForm(); }
  }

  private destroyCardElements(): void {
    this.resetDeferred();
    this.stripe = undefined;
    this.testMode.set(false);
    this.elementOrigin.set(null);
    this.offeredProfile.set(undefined);
    this.cardNumberValid.set(false);
    this.cardExpiryValid.set(false);
    this.cardCvcValid.set(false);
    this.cardErrors = null;
    for (const element of [this.cardNumber, this.cardExpiry, this.cardCvc]) {
      try {
        element?.destroy();
      } catch { /* Do not forward SDK diagnostics. */ }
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
        if (!knownProfile(config?.paymentProfile) || (config?.paymentProfile && !config.cardElementOrigin))
          throw new Error('Payment form unavailable');
        if (typeof key !== 'string' || !/^pk_test_[A-Za-z0-9]+$/.test(key)) throw new Error('Payment form configuration unavailable');
        if (config.cardElementOrigin != null && (location.protocol !== 'https:' ||
            config.cardElementOrigin !== location.origin ||
            (location.hostname !== 'localhost' && config.paymentProfile !== 'paypal-v1')))
          throw new Error('Payment form unavailable');
        // Never reuse a previous runtime after a rollout change. A reload selects it afresh.
        if (!window.requestPaymentScript?.(config.cardElementOrigin ? 'clover' : 'v3'))
          throw new Error('Payment form unavailable');
        return canUseStripe() ? of(config)
          : timer(0, 100).pipe(filter(canUseStripe), take(1), map(() => config));
      }),
      timeout({ first: 30000 }),
      take(1),
      tap(config => {
        this.testMode.set(true); // The configuration above requires a test publishable key.
        if (!config.cardElementOrigin) this.mountCardElements(config.publishableKey);
        else {
          this.stripe = getStripeInstance(config.publishableKey);
          this.offeredProfile.set(config.paymentProfile);
          this.elementOrigin.set(config.cardElementOrigin);
        }
      })
    ).subscribe({
      next: config => { if (!config.cardElementOrigin) this.paymentForm.set('ready'); },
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

    this.cardNumber = elements.create('cardNumber', { ...options, disableLink: true });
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
    const stripe = this.stripe;
    const card = this.cardNumber;
    const form = this.deferred;
    const generation = this.generation;
    const selection = this.selectionRevision;
    const name = this.checkoutForm().payment.nameOnCard().value().trim();
    if (!stripe || (!form && !card) || this.ownerChanged() || !canUseStripe() || !name || this.isActivatedSubmitButton()) {
      return;
    }

    this.loading.set(true);
    this.lookupFailed.set(false);
    let confirming: string | undefined;
    try {
      const selected = this.shipping.input();
      if (!selected || !this.shipping.isCurrent(selected, this.checkoutForm().address().value())) {
        this.statusMessage.set(this.paymentText('Choose'));
        return;
      }

      const stillCurrent = () => !this.ownerChanged() && generation === this.generation &&
        selection === this.selectionRevision && canUseStripe() &&
        !this.paymentFieldsDisabled() && !this.submissionBlocked() &&
        this.checkoutForm().payment.nameOnCard().value().trim() === name &&
        this.shipping.isCurrent(selected, this.checkoutForm().address().value()) &&
        (!form || (form === this.deferred && form.terms.key === this.currentTerms()?.key && this.elementComplete()));
      if (form) {
        const validation = await form.elements.submit();
        if (this.destroyed || form !== this.deferred) return;
        if (validation.error) {
          this.elementError.set(this.paymentText(this.payPalOffered() ? 'PayPalInvalid' : 'Invalid'));
          form.field.focus();
          return;
        }
        if (!stillCurrent()) return;
      }
      const prepared = await lastValueFrom(this.checkoutService.prepareCheckout(selected, this.shipping.separateFrom(),
        this.elementOrigin() ?? undefined, form?.terms.profile).pipe(timeout(60000), takeUntil(this.invalidated)));

      // Polling can observe a protected state before an earlier request returns.
      if (this.ownerChanged() || this.submissionBlocked()) return;
      this.differentCheckoutId = undefined;
      this.acceptStatus(prepared);
      const current = stillCurrent();
      if (prepared.paymentProfile !== form?.terms.profile) {
        this.shipping.remember(selected, prepared);
        throw { error: { code: 'payment_form_changed' } };
      }
      if (form && cardTerms(selected, prepared, this.offeredProfile())?.key !== form.terms.key)
        throw { error: { code: 'shipping_terms_mismatch' }, savedCheckout: prepared };
      this.shipping.remember(selected, prepared);
      if (prepared.state !== 'Ready') {
        if (prepared.state === 'Preparing' || prepared.state === 'Verifying')
          this.pollStatus(prepared.id);
        return;
      }

      if (!current) {
        this.statusMessage.set(this.paymentText('Changed'));
        return;
      }

      const issued = performance.now();
      const permission = !form ? this.checkoutService.confirmation(prepared.id) :
        prepared.paymentProfile ? this.checkoutService.confirmation(prepared.id, prepared, form.terms.presented) :
          this.checkoutService.confirmation(prepared.id, prepared);
      const confirmation = await lastValueFrom(permission.pipe(timeout(30000), takeUntil(this.invalidated)));
      if (this.ownerChanged() || this.submissionBlocked()) return;
      const view = confirmation.checkout;
      if (view.id !== prepared.id || view.attemptId !== prepared.attemptId ||
          !sameBilling(selected.billToAddress, view.billToAddress) ||
          view.paymentProfile !== prepared.paymentProfile ||
          (form && cardTerms(selected, view, this.offeredProfile())?.key !== form.terms.key)) {
        this.failForm();
        this.statusMessage.set(this.paymentText('Changed'));
        return;
      }
      if (confirmation.instruction === 'Review') this.reviewAttempt = view.attemptId;
      this.acceptStatus(view);
      const collect = confirmation.instruction === 'Collect' || (!form && confirmation.instruction === undefined);
      if (view.state !== 'Ready' || !collect || !confirmation.clientSecret || this.submissionBlocked()) {
        if (view.state === 'Verifying') this.pollStatus(prepared.id);
        if (confirmation.instruction === 'Review') this.statusMessage.set(this.paymentText('Review'));
        return;
      }
      if (!stillCurrent() || performance.now() - issued >= 30000 ||
          (form && !(Date.parse(view.expiresAt) > Date.now()))) {
        this.statusMessage.set(this.paymentText('Changed'));
        return;
      }
      if (form) rememberReturn(prepared.id);
      confirming = prepared.id;
      const result = await (form ? stripe.confirmPayment({
        elements: form.elements, clientSecret: confirmation.clientSecret, redirect: 'if_required',
        confirmParams: {
          return_url: location.origin + '/payments/return',
          payment_method_data: { billing_details: { name } }
        }
      }) : stripe.confirmCardPayment(confirmation.clientSecret, {
        payment_method: { card: card!, billing_details: { name } }
      }));
      if (this.ownerChanged() || generation !== this.generation || this.submissionBlocked()) return;
      if (result.error) {
        this.notificationService.showError(this.paymentText(form?.terms.presented ? 'WalletClosed' : 'Failed'));
      } else {
        this.confirmationPending.set(true);
      }
      // A browser callback, including success, cannot release an order. Read signed server verification.
      this.statusMessage.set(this.paymentText('Checking'));
      this.pollStatus(prepared.id);
    } catch (error: any) {
      if (this.ownerChanged() || generation !== this.generation || this.submissionBlocked()) return;
      if (confirming && form?.terms.profile) {
        // A dismissed or interrupted sheet is never an instruction to cancel the checkout.
        this.confirmationPending.set(true);
        this.statusMessage.set(this.paymentText('WalletClosed'));
        this.pollStatus(confirming);
        return;
      }
      const code = error?.error?.code;
      if (code === 'saved_address_changed') {
        this.shipping.savedAddressChanged.set(true);
        this.lookupFailed.set(true);
        return;
      }
      if (code === 'payment_form_changed') {
        this.failForm();
        this.statusMessage.set(this.paymentText('Changed'));
        return;
      }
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
        : this.paymentText('Uncertain'));
    } finally { this.loading.set(false); }
  }

  private handlePause(code?: string): boolean {
    if (code !== 'checkout_paused' && code !== 'fulfillment_release_not_ready') return false;
    this.availability.set('paused');
    return true;
  }

  private pollStatus(id: string): void {
    this.polling?.unsubscribe();
    this.polling = timer(0, 2000).pipe(take(61),
      exhaustMap(() => this.checkoutService.status(id).pipe(timeout(15000)))).subscribe({
      next: view => {
        if (view.id === id && this.checkout()?.id === id && view.attemptId === this.checkout()?.attemptId)
          this.acceptStatus(view);
      },
      error: () => this.statusMessage.set(this.paymentText('ReadFailed'))
    });
  }
  private acceptStatus(view: CheckoutView): boolean {
    if (this.ownerChanged()) return false;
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
        ? this.paymentText('Waiting')
        : this.paymentText('Saved'),
      Verifying: this.paymentText('Waiting'), PaymentVerified: 'Payment received. Your order is awaiting processing.',
      ReviewRequired: this.paymentText('Review'),
      CancelPending: this.cancellationText('CasePending'),
      Expired: 'This checkout has expired. Check its payment status before starting another.', Cancelled: this.cancellationText('CaseRetired')
    };
    const different = view.id === this.differentCheckoutId && !this.confirmationPending()
      && (view.state === 'Ready' || view.state === 'Preparing');
    const review = view.attemptId === this.reviewAttempt && ['Ready', 'Verifying'].includes(view.state);
    this.statusMessage.set(review ? this.paymentText('Review') : different
      ? 'A different checkout is open. Check the saved total before cancelling it to use this basket.'
      : messages[view.state]);
    if (['PaymentVerified', 'ReviewRequired', 'Expired', 'Cancelled'].includes(view.state)) this.polling?.unsubscribe();
    if (view.state === 'PaymentVerified') this.router.navigate(['checkout/success'], { queryParams: { checkout: view.id } });
    return true;
  }
  async resumeSavedCheckout(): Promise<void> {
    if (this.loading() || this.ownerChanged()) return;
    this.loading.set(true);
    try {
      const current = this.checkout();
      if (!current) {
        // Resolve an uncertain quoted start using its saved terms, even after offer expiry.
        this.shipping.reloadPlan();
        return;
      }
      // While paused or checking, recovery may read status but must never replay a start.
      const readOnly = this.paymentBlocked() || this.paymentFieldsDisabled() || !!this.elementOrigin();
      const view = await lastValueFrom((readOnly
        ? this.checkoutService.status(current.id)
        : this.checkoutService.resumeSavedCheckout(current.id)).pipe(takeUntil(this.invalidated)));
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

  protected submissionBlocked(): boolean {
    return this.paymentBlocked() || ['Expired', 'Cancelled'].includes(this.checkout()?.state ?? '');
  }

  canCancel(): boolean {
    return !this.paymentBlocked() && this.checkout()?.state !== 'Cancelled';
  }

  async cancelSavedCheckout(): Promise<void> {
    if (this.loading() || this.ownerChanged() || !this.canCancel()) return;
    this.loading.set(true);
    try {
      const view = await lastValueFrom(this.checkoutService.cancelSavedCheckout(this.checkout()?.id)
        .pipe(takeUntil(this.invalidated)));
      if (view && !this.destroyed && this.acceptStatus(view)) {
        if (view.state === 'Cancelled') {
          this.checkout.set(null);
          this.shipping.reloadPlan();
        }
        if (view.state === 'Verifying' || view.state === 'CancelPending') this.pollStatus(view.id);
      }
    } catch { if (!this.ownerChanged()) this.statusMessage.set(this.cancellationText('CaseCheck')); }
    finally { this.loading.set(false); }
  }

  onChange(event: any): void {
    this.cardErrors = event.error ? this.paymentText('Invalid') : null;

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
      !this.checkoutForm().payment.nameOnCard().value().trim() ||
      (this.elementOrigin() ? !this.elementComplete() :
        !this.cardNumberValid() || !this.cardExpiryValid() || !this.cardCvcValid())
    );
  }
}
