// Run against the loopback HTTPS production bundle with the real PaymentReturn middleware.
// The SDK is replaced before the consent loader can append a script. Block external hosts as well.
describe('D1a isolated card pilot', { scrollBehavior: 'center' }, () => {
  const checkout = '03670d39-60c3-4f4b-af3d-7cf8e588af15';
  const base = { totalMinor: 3625, currency: 'eur', subtotal: 30, shipping: 6.25, total: 36.25 };
  const basket = { id: 'isolated-basket', items: [
    { id: 1, productVariantId: 7, productName: 'Coat', quantity: 1, price: 30, pictureUrl: '/favicon.ico' }
  ] };
  const address = { firstName: 'Test', lastName: 'Buyer', street: 'Example 12', city: 'Ort',
    state: 'Sachsen', zipCode: '01234', countryCode: 'DE' };
  const root = 'app-checkout-payment';
  const submit = root + ' button[mat-raised-button]';

  function install(scenario: 'paid' | 'decline' | 'pending' | 'review' | 'lost' | 'return' | 'other', lang = 'en') {
    const origin = Cypress.config('baseUrl')!;
    expect(origin).to.match(/^https:\/\/localhost:\d+$/);
    const expiresAt = new Date(Date.now() + 600000).toISOString();
    const view = { ...base, id: checkout, attemptId: 'original', orderId: 32, shippingQuoteId: 'offer', expiresAt };
    const calls = { mounts: 0, scripts: 0, submit: 0, start: 0, permission: 0, confirmed: 0, reads: 0, legacy: 0 };
    let pilot = true;
    const verified = () => (scenario === 'paid' || scenario === 'return') && calls.reads > 1;
    cy.intercept('**/api/**', req => {
      const path = new URL(req.url).pathname.slice(5);
      if (path === 'basket') return req.reply({ body: basket });
      if (req.method === 'POST') {
        if (path === 'checkout/shipping-quotes') return req.reply({ body: {
          ...base, id: 'offer', requestKey: 'stable', deliveryMethodId: 1, ruleVersion: 'test',
          service: 'standard', expiresAt, lines: [{ productId: 1, variantId: 7, quantity: 1, unitPriceMinor: 3000 }]
        } });
        if (path === 'checkout/quoted') {
          calls.start++;
          expect(req.body.purchase.requestKey).to.equal('stable');
          expect(req.headers['x-card-element-origin']).to.equal(origin);
          return req.reply({ body: { ...view, state: 'Ready' } });
        }
        if (path === 'checkout/' + checkout + '/card-element/confirmation') {
          calls.permission++;
          expect(req.body).to.include({ attemptId: 'original', currency: 'eur', totalMinor: 3625, origin });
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
          return req.reply({ body: { id: scenario === 'other' ? 2 : 1, displayName: 'Test', email: 'buyer@example.invalid',
            emailConfirmed: true, token: 'synthetic-only', role: 'Member' } });
        case 'account/address': return req.reply({ body: address });
        case 'shop/currency': return req.reply({ body: { currency: 'eur' } });
        case 'localization/version': return req.reply({ body: { version: 1 } });
        case 'localization/' + lang: return req.reply({ body: { culture: lang, version: 1,
          entries: { 'Checkout.Payment.Saved': lang === 'de' ? 'Gespeichert' : 'Saved' } } });
        case 'checkout/shipping-mode': return req.reply({ body: { requiresQuote: true } });
        case 'checkout/availability': return req.reply({ body: { canStart: true } });
        case 'checkout/payment-configuration': return req.reply({ body: {
          publishableKey: 'pk_test_synthetic', ...(pilot ? { cardElementOrigin: origin } : {})
        } });
        case 'checkout/' + checkout:
          calls.reads++;
          if (scenario === 'other') return req.reply({ statusCode: 404, body: { code: 'checkout_not_found' } });
          return req.reply({ body: { ...view, state: verified() ? 'PaymentVerified' : 'Ready' } });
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
          expect(child.src).to.equal('https://js.stripe.com/clover/stripe.js');
          calls.scripts++;
          Object.assign(win, { Stripe: () => ({
            elements: (options: any) => ({
              create: (type: string, presentation: any) => {
                if (type !== 'payment') {
                  expect(pilot).to.equal(false);
                  calls.legacy++;
                  return { mount() {}, on() {}, update() {}, destroy() {} };
                }
                expect(options.allowedPaymentMethodTypes).to.deep.equal(['card']);
                expect(options.amount).to.equal(3625);
                expect(options.captureMethod).to.equal('automatic');
                expect(options.locale).to.equal(lang === 'fa' ? 'en' : lang);
                expect(presentation.wallets).to.deep.equal({ applePay: 'never', googlePay: 'never', link: 'never' });
                const events: Record<string, (arg?: unknown) => void> = {};
                return {
                  on: (key: string, callback: () => void) => events[key] = callback,
                  mount: (node: HTMLElement) => {
                    calls.mounts++;
                    node.textContent = 'Synthetic card';
                    events.ready();
                    events.change({ complete: true, value: { type: 'card' } });
                  },
                  update() {}, focus() {}, destroy() {}
                };
              },
              update() {},
              submit: async () => { calls.submit++; return {}; }
            }),
            confirmPayment: async (args: any) => {
              calls.confirmed++;
              expect(args.redirect).to.equal('if_required');
              expect(args.confirmParams.return_url).to.equal(origin + '/payments/return');
              expect(args.confirmParams.payment_method_data.billing_details.name).to.equal('Test Buyer');
              return scenario === 'decline' ? { error: { message: 'D1A_CANARY' } } : { paymentIntent: { status: 'succeeded' } };
            }
          }) });
          return child;
        }
        return append.call(this, child) as T;
      };
    });
    return { calls, rollback: () => pilot = false };
  }

  function pay() {
    cy.visit('/basket');
    cy.contains('button', 'Accept').click();
    cy.get('button[routerLink="/checkout"]').click();
    cy.get('app-checkout-address button[cdkStepperNext]').should('be.enabled').click();
    cy.get('app-checkout-shipping-quote button').click();
    cy.get('app-checkout-delivery button[cdkStepperNext]').click();
    cy.get('app-checkout-review button[mat-raised-button]').click();
    cy.contains(root, 'Synthetic card').should('be.visible');
    cy.get(root + ' input').first().type('Test Buyer');
    cy.get(submit).should('be.enabled').click();
  }

  function clean() {
    cy.location('href').should('not.contain', 'D1A_CANARY');
    cy.document().then(doc => expect(doc.referrer).not.to.contain('D1A_CANARY'));
    cy.window().then(win => expect(JSON.stringify([win.localStorage, win.sessionStorage])).not.to.contain('D1A_CANARY'));
    cy.get('body').should('not.contain.text', 'D1A_CANARY');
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
      cy.wrap(calls).its('reads').should('be.greaterThan', 0);
      cy.then(() => expect(calls).to.include({ start: 1, permission: 1, confirmed: scenario === 'decline' ? 1 : 0 }));
      clean();
    });
  }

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
    cy.then(() => expect(calls).to.include({ reads: 0, start: 0, permission: 0, confirmed: 0 }));
    clean();
  });

  for (const scenario of ['other', 'return'] as const) {
    it('discards a synthetic first-hop query and reads only authorized status for ' + scenario, () => {
      const { calls } = install(scenario);
      cy.visit('/payments/return?payment_intent_client_secret=D1A_CANARY&next=D1A_CANARY', { log: false });
      cy.location('pathname').should('eq', '/checkout/payment-return');
      cy.wrap(calls).its('reads').should('be.greaterThan', 0);
      if (scenario === 'return') cy.contains('Payment received').should('be.visible');
      else cy.get('body').should('not.contain.text', 'Payment received');
      clean();
      cy.reload();
      clean();
      cy.then(() => expect(calls).to.include({ start: 0, permission: 0, confirmed: 0 }));
    });
  }
});
