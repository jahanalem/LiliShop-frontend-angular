// Run against the loopback HTTPS production bundle with the real PaymentReturn middleware.
// The SDK is replaced before the consent loader can append a script. Block external hosts as well.
describe('Isolated card, wallet and PayPal pilot', { scrollBehavior: 'center' }, () => {
  const checkout = '03670d39-60c3-4f4b-af3d-7cf8e588af15';
  const requestKey = '716b7cc8-c991-4941-ba12-c189c238bae0';
  const base = { totalMinor: 3625, currency: 'eur', subtotal: 30, shipping: 6.25, total: 36.25 };
  const basket = { id: 'isolated-basket', items: [
    { id: 1, productVariantId: 7, productName: 'Coat', quantity: 1, price: 30, pictureUrl: '/favicon.ico' }
  ] };
  const address = { firstName: 'Test', lastName: 'Buyer', street: 'Example 12', city: 'Ort',
    state: 'Sachsen', zipCode: '01234', countryCode: 'DE' };
  const root = 'app-checkout-payment';
  const submit = root + ' button[mat-raised-button]';

  function install(scenario: 'legacy' | 'paid' | 'decline' | 'pending' | 'review' | 'lost' | 'return' | 'other' |
    'apple' | 'google' | 'fallback' | 'dismiss' | 'interrupted' |
    'paypal-before' | 'paypal-after' | 'paypal-lost' | 'paypal-other' | 'paypal-close' |
    'paypal-reject' | 'paypal-interrupted' | 'paypal-card', lang = 'en') {
    const origin = Cypress.config('baseUrl')!;
    expect(origin).to.match(/^https:\/\/localhost:\d+$/);
    const expiresAt = new Date(Date.now() + 600000).toISOString();
    const payPal = scenario.startsWith('paypal-');
    const paymentProfile = payPal ? 'paypal-v1' : scenario === 'apple' || scenario === 'dismiss' ? 'apple-v1' :
      scenario === 'google' || scenario === 'interrupted' ? 'google-v1' : scenario === 'fallback' ? 'both-v1' : undefined;
    const selected = payPal && scenario !== 'paypal-card' ? 'paypal' :
      paymentProfile === 'apple-v1' ? 'apple_pay' : paymentProfile === 'google-v1' ? 'google_pay' : 'card';
    const view = { ...base, id: checkout, attemptId: 'original', orderId: 32, shippingQuoteId: 'offer', expiresAt, paymentProfile };
    const calls = {
      mounts: 0, scripts: 0, submit: 0, start: 0, permission: 0, confirmed: 0,
      statusReads: 0, recoveryReads: 0, legacy: 0
    };
    let pilot = scenario !== 'legacy';
    const verified = () => scenario === 'paypal-after' ||
      ['legacy', 'paid', 'return', 'apple', 'google', 'fallback', 'paypal-card', 'paypal-before'].includes(scenario) && calls.statusReads > 1;
    const otherOwner = () => scenario === 'other' || (scenario === 'paypal-other' && calls.confirmed > 0);
    cy.intercept({ hostname: /(^|\.)paypal(objects)?\.com$/i }, req => {
      req.destroy();
      throw new Error('External payment request in isolated checkout');
    });
    cy.intercept('**/api/**', req => {
      const path = new URL(req.url).pathname.slice(5);
      if (path === 'basket') return req.reply({ body: basket });
      if (req.method === 'POST') {
        const quote = {
          ...base, id: 'offer', requestKey, deliveryMethodId: 1, ruleVersion: 'test',
          service: 'standard', expiresAt, lines: [{ productId: 1, variantId: 7, quantity: 1, unitPriceMinor: 3000 }]
        };
        if (path === 'checkout/shipping-quotes') return req.reply({body:quote});
        if (path === 'checkout/by-request/' + requestKey) {
          calls.recoveryReads++;
          // The fresh return document needs the original reviewed basket for cleanup.
          // This lookup follows verification and cannot advance the simulated payment.
          if (scenario === 'paypal-before' || scenario === 'paypal-after') {
            expect(verified(), 'server verification precedes recovery').to.equal(true);
            req.alias = 'paidBasketRecovery';
          }
          expect(Object.keys(req.body).sort()).to.deep.equal(['basketId','lines']);
          if (otherOwner()) return req.reply({body:{found:false}});
          const state = verified() ? 'PaymentVerified' :
            ['interrupted','paypal-interrupted','paypal-close'].includes(scenario) ? 'Verifying' : 'Ready';
          return req.reply({body:{found:true,checkout:{...view,state},recovery:{
            shipToAddress:address,deliveryMethodId:1,lines:[{productId:1,productVariantId:7,quantity:1}],
            shippingQuote:quote,matchesBasket:req.body.basketId===basket.id
          }}});
        }
        if (path === 'checkout/quoted' + (paymentProfile ? '/wallet/' + paymentProfile : '')) {
          calls.start++;
          expect(req.body.purchase.shipToAddress.street).to.equal(address.street);
          expect(req.body.purchase.requestKey).to.equal(requestKey);
          expect(req.headers['x-card-element-origin']).to.equal(pilot ? origin : undefined);
          return req.reply({ body: { ...view, state: 'Ready' } });
        }
        if (path === 'checkout/' + checkout + '/confirmation') {
          expect(scenario).to.equal('legacy');
          calls.permission++;
          return req.reply({ body: { checkout: { ...view, state: 'Ready' }, clientSecret: 'D1A_CANARY' } });
        }
        if (path === 'checkout/' + checkout + '/card-element/confirmation') {
          expect(pilot).to.equal(true);
          calls.permission++;
          expect(req.body).to.include({ attemptId: 'original', currency: 'eur', totalMinor: 3625, origin });
          if (paymentProfile) expect(req.body).to.include({ paymentProfile, presentedProfile: paymentProfile });
          if (scenario === 'lost') return req.reply({ statusCode: 503, body: { code: 'checkout_temporarily_unavailable' } });
          const wait = scenario === 'pending' || scenario === 'review';
          return req.reply({ body: {
            checkout: { ...view, state: wait ? 'Verifying' : 'Ready' },
            instruction: wait ? (scenario === 'review' ? 'Review' : 'Wait') : 'Collect',
            clientSecret: wait ? null : 'D1A_CANARY'
          } });
        }
        throw new Error('Unexpected checkout write');
      }
      switch (path) {
        case 'account/currentuser':
          return req.reply({ body: { id: otherOwner() ? 2 : 1, displayName: 'Test', email: 'buyer@example.invalid',
            emailConfirmed: true, token: 'synthetic-only', role: 'Member' } });
        case 'account/address': return req.reply({ body: address });
        case 'shop/currency': return req.reply({ body: { currency: 'eur' } });
        case 'localization/version': return req.reply({ body: { version: 1 } });
        case 'localization/' + lang: return req.reply({ body: { culture: lang, version: 1,
          entries: { 'Checkout.Payment.Saved': lang === 'de' ? 'Gespeichert' : 'Saved',
            ...(lang === 'de' ? { 'Checkout.Payment.BillingName': 'Rechnungsname',
              'Checkout.Payment.PayPalHint': 'PayPal oder Karte verwenden' } : {}) } } });
        case 'checkout/shipping-mode': return req.reply({ body: { requiresQuote: true } });
        case 'checkout/availability': return req.reply({ body: { canStart: true } });
        case 'checkout/payment-configuration': return req.reply({ body: {
          publishableKey: 'pk_test_synthetic', ...(pilot ? { cardElementOrigin: origin, paymentProfile } : {})
        } });
        case 'checkout/' + checkout:
          expect(req.method).to.equal('GET');
          calls.statusReads++;
          if (otherOwner()) return req.reply({ statusCode: 404, body: { code: 'checkout_not_found' } });
          return req.reply({ body: { ...view, state: verified() ? 'PaymentVerified' :
            ['interrupted', 'paypal-interrupted', 'paypal-close'].includes(scenario) ? 'Verifying' : 'Ready' } });
        case 'fulfillment/orders/32': return req.reply({ body: { processing: 'Complete', email: 'Accepted' } });
        default: return req.reply({ body: [] });
      }
    });
    cy.on('window:before:load', win => {
      win.localStorage.setItem('token', JSON.stringify('synthetic-only'));
      win.localStorage.setItem('basket_id', JSON.stringify(basket.id));
      win.localStorage.setItem('ls-lang', JSON.stringify({ code: lang, dir: ['fa','ar'].includes(lang) ? 'rtl' : 'ltr', source: 'user' }));
      if (scenario === 'return' || scenario === 'other') win.sessionStorage.setItem('lilishop.payment-return.v1', checkout);
      const append = win.Node.prototype.appendChild;
      win.Node.prototype.appendChild = function<T extends Node>(child: T): T {
        if (child instanceof win.HTMLScriptElement && child.src.startsWith('https://js.stripe.com/')) {
          expect(child.src).to.equal(pilot ? 'https://js.stripe.com/clover/stripe.js' : 'https://js.stripe.com/v3/');
          expect(child.id).to.equal('stripe-js');
          expect(child.crossOrigin).to.equal('anonymous');
          calls.scripts++;
          Object.assign(win, { Stripe: () => ({
            elements: (options: any) => ({
              create: (type: string, presentation: any) => {
                if (type !== 'payment') {
                  expect(pilot).to.equal(false);
                  expect(type).to.equal(['cardNumber', 'cardExpiry', 'cardCvc'][calls.legacy++]);
                  if (type === 'cardNumber') expect(presentation.disableLink).to.equal(true);
                  return {
                    mount(node: HTMLElement) { node.textContent = 'Synthetic ' + type; },
                    update() {}, destroy() {},
                    on(event: string, handler: (value: unknown) => void) {
                      if (event === 'change') handler({ elementType: type, complete: true });
                    }
                  };
                }
                expect(pilot).to.equal(true);
                expect(options.allowedPaymentMethodTypes).to.deep.equal(payPal ? ['card', 'paypal'] : ['card']);
                if (payPal) {
                  expect(presentation.layout).to.equal('tabs');
                  expect(presentation.paymentMethodOrder).to.deep.equal(['card', 'paypal']);
                }
                expect(options.amount).to.equal(3625);
                expect(options.captureMethod).to.equal('automatic');
                expect(options.locale).to.equal(lang === 'fa' ? 'en' : lang);
                expect(presentation.wallets).to.deep.equal({
                  applePay: paymentProfile === 'apple-v1' || paymentProfile === 'both-v1' ? 'auto' : 'never',
                  googlePay: paymentProfile === 'google-v1' || paymentProfile === 'both-v1' ? 'auto' : 'never',
                  link: 'never'
                });
                const events: Record<string, (arg?: unknown) => void> = {};
                return {
                  on: (key: string, callback: () => void) => events[key] = callback,
                  mount: (node: HTMLElement) => {
                    calls.mounts++;
                    node.textContent = 'Synthetic card';
                    events.ready();
                    events.change({ complete: true, value: { type: selected, billingDetails: { address: { country: 'XX' } } } });
                  },
                  update() {}, focus() {}, destroy() {}
                };
              },
              update() {},
              submit: async () => { calls.submit++; return {}; }
            }),
            confirmCardPayment: async (_secret: string, args: any) => {
              expect(pilot).to.equal(false);
              expect(args.payment_method.billing_details.name).to.equal('Test Buyer');
              calls.confirmed++;
              return { paymentIntent: { status: 'succeeded' } };
            },
            confirmPayment: async (args: any) => {
              expect(pilot).to.equal(true);
              calls.confirmed++;
              expect(args.redirect).to.equal('if_required');
              expect(args.confirmParams.return_url).to.equal(origin + '/payments/return');
              expect(args.confirmParams.payment_method_data.billing_details.name).to.equal('Test Buyer');
              if (scenario === 'interrupted' || scenario === 'paypal-interrupted') throw new Error('D1A_CANARY');
              // Simulate leaving for approval. The test drives only the local controlled hop.
              if (payPal && scenario !== 'paypal-card' && scenario !== 'paypal-reject') return new Promise(() => {});
              return scenario === 'decline' || scenario === 'dismiss' || scenario === 'paypal-reject'
                ? { error: { message: 'D1A_CANARY' } } : { paymentIntent: { status: 'succeeded' } };
            }
          }) });
          return child;
        }
        return append.call(this, child) as T;
      };
    });
    return { calls, rollback: () => pilot = false };
  }

  function pay(legacy = false, doubleSubmit = false) {
    cy.visit('/basket');
    cy.contains('button', 'Accept').click();
    cy.get('button[routerLink="/checkout"]').click();
    cy.get('app-checkout-address button[cdkStepperNext]').should('be.enabled').click();
    cy.get('app-checkout-shipping-quote button').click();
    cy.get('app-checkout-delivery button[cdkStepperNext]').click();
    cy.get('app-checkout-review button[mat-raised-button]').click();
    if (legacy) cy.get(root + ' .stripe-element').should('have.length', 3).and('be.visible').each((field, index) => {
      expect(field.text()).to.equal('Synthetic ' + ['cardNumber', 'cardExpiry', 'cardCvc'][index]);
    });
    else cy.contains(root, 'Synthetic card').should('be.visible');
    cy.get(root + ' .test-mode').should('be.visible').and('contain.text', 'Stripe test mode');
    cy.get(root + ' input').first().type('Test Buyer');
    if (doubleSubmit) {
      cy.get(submit).should('be.enabled').then(button => {
        button[0].click();
        button[0].click();
      });
    } else cy.get(submit).should('be.enabled').click();
  }

  function clean() {
    cy.location('href').should('not.contain', 'D1A_CANARY');
    cy.document().then(doc => expect(doc.referrer).not.to.contain('D1A_CANARY'));
    cy.window().then(win => expect(JSON.stringify([win.localStorage, win.sessionStorage])).not.to.contain('D1A_CANARY'));
    cy.get('body').should('not.contain.text', 'D1A_CANARY');
  }

  it('requires both consent and runtime selection and rejects a switch in the same document', () => {
    const { calls } = install('paid');
    cy.visit('/basket');
    cy.contains('button', 'Accept').click();
    cy.window().then(win => {
      const { handleDecline, handleAccept, requestPaymentScript } = win as unknown as {
        handleDecline(): void; handleAccept(): void; requestPaymentScript(runtime: string): boolean;
      };
      expect(calls.scripts).to.equal(0);
      handleDecline();
      expect(requestPaymentScript('clover')).to.equal(true);
      expect(calls.scripts).to.equal(0);
      handleAccept();
      handleAccept();
      expect(requestPaymentScript('clover')).to.equal(true);
      expect(requestPaymentScript('v3')).to.equal(false);
      expect(calls).to.include({ scripts: 1, start: 0, permission: 0, confirmed: 0 });
    });
  });

  for (const scenario of ['paypal-before', 'paypal-after', 'paypal-lost', 'paypal-other'] as const) {
    it('D1c accepts only authorized server evidence on return for ' + scenario, () => {
      const { calls } = install(scenario);
      pay(false, true);
      cy.wrap(calls).its('confirmed').should('eq', 1);
      cy.get(submit).should('be.disabled');
      cy.window().then(win => {
        const key = 'lilishop.payment-return.v1';
        expect(win.sessionStorage.getItem(key)).to.equal(checkout);
        if (scenario === 'paypal-lost') win.sessionStorage.removeItem(key);
      });
      cy.visit('/payments/return?payment_intent_client_secret=D1A_CANARY&token=D1A_CANARY&PayerID=D1A_CANARY&redirect_status=succeeded&next=D1A_CANARY',
        { log: false });
      cy.location('pathname').should('eq', '/checkout/payment-return');
      if (scenario === 'paypal-lost') {
        cy.get('a[href="/orders"]').should('exist');
        cy.then(() => expect(calls).to.include({ statusReads: 0, recoveryReads: 0 }));
      } else {
        cy.wrap(calls).its('statusReads').should('be.greaterThan', 0);
        if (scenario === 'paypal-other') {
          cy.get('a[href="/orders"]').should('exist');
          cy.get('body').should('not.contain.text', 'Payment received');
          cy.get('a[href="/orders/32"]').should('not.exist');
          cy.then(() => expect(calls).to.include({ statusReads: 1, recoveryReads: 0 }));
        } else {
          if (scenario === 'paypal-before') cy.get('body').should('not.contain.text', 'Payment received');
          cy.contains('Payment received').should('be.visible');
          cy.wait('@paidBasketRecovery', { log: false }).its('response.statusCode').should('eq', 200);
          cy.window().should(win => expect(win.localStorage.getItem('lilishop.checkout.v2:1')).to.be.null);
          cy.then(() => expect(calls).to.include({
            statusReads: scenario === 'paypal-before' ? 2 : 1, recoveryReads: 1
          }));
        }
      }
      clean();
      cy.then(() => expect(calls).to.include({ scripts: 1, start: 1, submit: 1, permission: 1, confirmed: 1 }));
    });
  }

  for (const [scenario, lang] of [['paypal-reject', 'de'], ['paypal-interrupted', 'fa'], ['paypal-close', 'ar']] as const) {
    it('D1c retains the checkout across ' + scenario + ' and reload after rollback', () => {
      const { calls, rollback } = install(scenario, lang);
      pay();
      cy.wrap(calls).its('confirmed').should('eq', 1);
      if (lang === 'de') {
        cy.contains(root, 'Rechnungsname').should('exist');
        cy.contains(root, 'PayPal oder Karte verwenden').should('be.visible');
      } else cy.get('html').should('have.attr', 'dir', 'rtl');
      if (scenario !== 'paypal-close') cy.wrap(calls).its('statusReads').should('be.greaterThan', 0);
      if (scenario !== 'paypal-reject') cy.get(submit).should('be.disabled');
      clean();
      // Simulate losing the tab while away, retaining only the original saved purchase.
      cy.window().then(win => win.sessionStorage.clear());
      cy.then(rollback);
      cy.reload();
      cy.wrap(calls).its('legacy').should('eq', 3);
      cy.wrap(calls).its('recoveryReads').should('eq', 1);
      cy.get(submit).should('be.disabled');
      cy.then(() => expect(calls).to.include({ scripts: 2, start: 1, submit: 1, permission: 1, confirmed: 1 }));
      clean();
    });
  }

  it('D1c permits card fallback when Stripe renders only card', () => {
    const { calls } = install('paypal-card');
    pay();
    cy.location('pathname').should('eq', '/checkout/success');
    cy.then(() => expect(calls).to.include({ scripts: 1, start: 1, permission: 1, confirmed: 1 }));
    clean();
  });

  it('uses only v3 and the original confirmation route when the pilot origin is absent', () => {
    const { calls } = install('legacy');
    pay(true);
    cy.location('pathname').should('eq', '/checkout/success');
    cy.then(() => expect(calls).to.include({ scripts: 1, legacy: 3, mounts: 0, submit: 0, start: 1, permission: 1, confirmed: 1 }));
    clean();
  });

  for (const [scenario, language] of [['apple', 'de'], ['google', 'fa'], ['fallback', 'ar']] as const) {
    it('D1b authorizes one simulated ' + scenario + ' collection and waits for verification', () => {
      const { calls } = install(scenario, language);
      pay();
      cy.get(submit).should('be.disabled');
      if (language !== 'de') cy.get('html').should('have.attr', 'dir', 'rtl');
      cy.location('pathname').should('eq', '/checkout/success');
      cy.then(() => {
        expect(calls).to.include({ scripts: 1, mounts: 1, submit: 1, start: 1, permission: 1, confirmed: 1, legacy: 0 });
        expect(calls.statusReads).to.be.greaterThan(1);
      });
      clean();
    });
  }

  for (const scenario of ['dismiss', 'interrupted'] as const) {
    it('D1b preserves the checkout across ' + scenario + ' and rollback without cancellation', () => {
      const { calls, rollback } = install(scenario);
      pay();
      cy.wrap(calls).its('statusReads').should('be.greaterThan', 0);
      if (scenario === 'interrupted') cy.get(submit).should('be.disabled');
      clean();
      cy.then(rollback);
      cy.reload();
      cy.wrap(calls).its('legacy').should('eq', 3);
      cy.get(submit).should('be.disabled');
      cy.then(() => expect(calls).to.include({ scripts: 2, start: 1, permission: 1, confirmed: 1 }));
      clean();
    });
  }

  it('submits once and waits for verified status before navigation', () => {
    const { calls } = install('paid');
    pay();
    cy.get(submit).should('be.disabled');
    cy.location('pathname').should('eq', '/checkout/success');
    cy.then(() => expect(calls).to.include({ scripts: 1, mounts: 1, submit: 1, start: 1, confirmed: 1, permission: 1 }));
    clean();
  });

  for (const [scenario, language] of [['decline','de'], ['pending','fa'], ['review','ar'], ['lost','en']] as const) {
    it('retains the original checkout after ' + scenario + ' and allows a safe rollback', () => {
      const { calls, rollback } = install(scenario, language);
      pay();
      cy.wrap(calls).its('permission').should('eq', 1);
      if (language === 'fa' || language === 'ar') cy.get('html').should('have.attr', 'dir', 'rtl');
      if (scenario === 'decline') cy.wrap(calls).its('confirmed').should('eq', 1);
      if (scenario === 'lost') cy.contains(root, 'uncertain').should('be.visible');
      if (scenario === 'review' || scenario === 'pending') cy.get(submit).should('be.disabled');
      clean();
      cy.then(rollback);
      cy.reload();
      cy.wrap(calls).its('legacy').should('eq', 3);
      cy.wrap(calls).its('recoveryReads').should('eq', 1);
      cy.then(() => expect(calls).to.include({ scripts: 2, start: 1, permission: 1, confirmed: scenario === 'decline' ? 1 : 0 }));
      clean();
    });
  }

  // D5 characterization of the existing registered recovery format. This is
  // evidence of shared-device exposure, not a requirement to keep that format.
  it('D5b keeps only opaque recovery references for a pending registered checkout after logout', () => {
    const {calls}=install('pending');
    cy.intercept('POST','**/api/account/logout',{statusCode:204}).as('logout');
    pay();
    cy.wrap(calls).its('permission').should('eq',1);
    cy.get(submit).should('be.disabled');
    cy.get('button.ls-header__user').click();
    cy.contains('button[mat-menu-item] mat-icon',/^logout$/).click();
    cy.wait('@logout',{log:false});
    cy.location('pathname').should('eq','/account/login');
    cy.window({log:false}).should(win=>{
      expect(win.localStorage.getItem('token')===null,'session token removed').to.equal(true);
      expect(win.localStorage.getItem('lilishop.checkout.v1:1')===null,'no legacy form').to.equal(true);
      const saved=JSON.parse(win.localStorage.getItem('lilishop.checkout.v2:1') ?? 'null');
      expect(saved?.checkoutId===checkout && saved.requestKey===requestKey && saved.quoted===true &&
        Object.keys(saved).length===3,'only original recovery identity retained').to.equal(true);
      const data=JSON.stringify([win.localStorage,win.sessionStorage]);
      expect([address.street,address.lastName,address.zipCode,'D1A_CANARY'].some(v=>data.includes(v)),
        'no checkout contact or payment data').to.equal(false);
    });
    cy.then(()=>expect(calls).to.include({start:1,permission:1,confirmed:0}));
    clean();
  });

  it('keeps the first redirect fixed and the landing read-only when the tab reference is missing', () => {
    const { calls } = install('lost');
    cy.request({ url: '/payments/return?ignored=D1A_CANARY', followRedirect: false, log: false }).then(response => {
      expect(response.status).to.equal(303);
      expect(response.headers.location).to.equal('/checkout/payment-return#');
      expect(response.headers['cache-control']).to.include('no-store');
      expect(response.headers['referrer-policy']).to.equal('no-referrer');
      expect(response.headers['content-security-policy']).to.include("default-src 'none'");
      expect(JSON.stringify(response.headers)).not.to.contain('D1A_CANARY');
    });
    cy.visit('/checkout/payment-return');
    cy.get('a[href="/orders"]').should('exist');
    cy.then(() => expect(calls).to.include({ statusReads: 0, recoveryReads: 0, start: 0, permission: 0, confirmed: 0 }));
    clean();
  });

  for (const scenario of ['other', 'return'] as const) {
    it('discards a synthetic first-hop query and reads only authorized status for ' + scenario, () => {
      const { calls } = install(scenario);
      cy.visit('/payments/return?payment_intent_client_secret=D1A_CANARY&next=D1A_CANARY', { log: false });
      cy.location('pathname').should('eq', '/checkout/payment-return');
      cy.wrap(calls).its('statusReads').should('be.greaterThan', 0);
      if (scenario === 'return') cy.contains('Payment received').should('be.visible');
      else cy.get('body').should('not.contain.text', 'Payment received');
      clean();
      cy.reload();
      clean();
      cy.then(() => expect(calls).to.include({ start: 0, permission: 0, confirmed: 0 }));
    });
  }
});
