// Run only on an isolated localhost HTTPS bundle. No account session, provider SDK or email.
describe('D2a guest purchase', { scrollBehavior: 'center' }, () => {
  const values = { firstName: 'Test', lastName: 'Guest', street: 'Example 12', city: 'Ort',
    state: 'Sachsen', zipCode: '01234', countryCode: 'DE' };
  const lines = [{ productId: 1, productVariantId: 7, quantity: 1 }];
  const basket = { id: 'legacy-only', items: [{ id: 1, productName: 'Coat', quantity: 1,
    price: 99, pictureUrl: '/favicon.ico' }] };
  const amounts = { totalMinor: 3625, currency: 'eur', subtotal: 30, shipping: 6.25, total: 36.25,
    financialHash: 'A'.repeat(64), financial: { treatment: 'Taxable', productDiscountMinor: 0,
      orderDiscountMinor: 0, netMinor: 3046, taxMinor: 579, grossMinor: 3625,
      rates: [{ rateBps: 1900, netMinor: 3046, taxMinor: 579, grossMinor: 3625 }] } };
  const guest = 'app-guest-checkout';
  const email = 'guest@example.invalid';
  const title = { en: 'Guest checkout', de: 'Als Gast bestellen', fa: 'خرید مهمان', ar: 'الشراء كضيف' };
  const paid = { en: 'Payment verified. Your order is being processed.', de: 'Zahlung bestätigt. Ihre Bestellung wird bearbeitet.',
    fa: 'پرداخت تأیید شد. سفارش شما در حال پردازش است.', ar: 'تم تأكيد الدفع. طلبك قيد المعالجة.' };

  function install(scenario: 'new' | 'paused' | 'resume' | 'stale' | 'expired', lang: keyof typeof title = 'en') {
    expect(Cypress.config('baseUrl')).to.match(/^https:\/\/localhost:\d+$/);
    const expiresAt = new Date(Date.now() + 600000).toISOString();
    let accepted = scenario === 'resume';
    let csrf = accepted ? 'verified' : '';
    let confirmed = 0, starts = 0;
    const view = { ...amounts, id: 'purchase', attemptId: 'original', shippingQuoteId: 'offer', expiresAt,
      billToAddress: { ...values, street: 'Invoice 34' } };
    const session = () => ({ csrf, accepted, challenged: csrf === 'pending',
      verified: csrf === 'verified', canStart: !accepted && scenario !== 'paused', email: csrf === 'verified' ? email : null });
    cy.on('window:before:load', win => {
      win.localStorage.setItem('basket_id', JSON.stringify(basket.id));
      win.localStorage.setItem('ls-lang', JSON.stringify({ code: lang, dir: ['fa','ar'].includes(lang) ? 'rtl' : 'ltr', source: 'user' }));
      const append = win.Node.prototype.appendChild;
      win.Node.prototype.appendChild = function<T extends Node>(child: T): T {
        if (child instanceof win.HTMLScriptElement && child.src.startsWith('https://js.stripe.com/'))
          throw new Error('Guest checkout must not load a provider');
        return append.call(this, child) as T;
      };
    });
    cy.intercept('**/api/**', req => {
      const url = new URL(req.url);
      const path = url.pathname.slice(5);
      if (path === 'basket' && req.method === 'GET') return req.reply({ body: basket });
      if (path === 'localization/version') return req.reply({ body: { version: 1 } });
      if (path === 'localization/' + lang) return req.reply({ body: { culture: lang, version: 1, entries: {
        'Checkout.Guest.Title': title[lang], 'Checkout.Guest.Paid': paid[lang],
        'Checkout.Guest.Expired': 'Session expired', 'Checkout.Guest.Stale': 'Review again',
        'Checkout.Guest.Paused': 'Guest checkout unavailable' } } });
      if (path === 'shop/currency') return req.reply({ body: { currency: 'eur' } });
      if (!path.startsWith('guest/')) {
        expect(path.startsWith('checkout/')).to.equal(false);
        expect(req.method).to.equal('GET');
        return req.reply({ body: [] });
      }
      expect(url.search).to.equal('');
      expect(req.headers['authorization']).to.be.undefined;
      expect(req.headers['x-guest-request']).to.equal('1');
      if (path !== 'guest/session') expect(req.headers['x-guest-csrf']).to.equal(csrf);
      switch (req.method + ' ' + path) {
        case 'GET guest/session': return req.reply({ body: session() });
        case 'POST guest/session':
          expect(csrf).to.equal('');
          csrf = 'draft';
          return req.reply({ body: session() });
        case 'GET guest/basket':
          if (scenario === 'expired') return req.reply({ statusCode: 403, body: { code: 'guest_csrf' } });
          return req.reply({ body: { version: 0, lines: [] } });
        case 'PUT guest/basket':
          // A legacy selection without a variant is resolved only on the server.
          expect(req.body).to.deep.equal({ version: 0, lines: [{ productId: 1, quantity: 1 }] });
          if (scenario === 'stale') return req.reply({ statusCode: 409, body: { code: 'guest_basket_conflict' } });
          return req.reply({ body: { version: 1, lines } });
        case 'POST guest/contact':
          expect(req.body).to.deep.equal({ email, language: lang });
          csrf = 'pending';
          return req.reply({ body: session() });
        case 'POST guest/verify':
          expect(Object.keys(req.body)).to.deep.equal(['code']);
          csrf = 'verified';
          return req.reply({ body: session() });
        case 'POST guest/shipping-quotes':
          expect(req.body).to.deep.equal({ basketVersion: 1, shipToAddress: values, billToAddress: view.billToAddress, service: 'standard' });
          return req.reply({ body: { ...amounts, id: 'offer', requestKey: 'fixture', ruleVersion: '1', service: 'standard',
            expiresAt, lines: [{ productId: 1, variantId: 7, quantity: 1, unitPriceMinor: 3000 }] } });
        case 'POST guest/checkout':
          expect(++starts).to.equal(1);
          expect(req.body).to.deep.include({ basketVersion: 1, shipToAddress: values, billToAddress: view.billToAddress, requestKey: 'fixture' });
          expect(req.body.quote.financialHash).to.equal(amounts.financialHash);
          accepted = true;
          return req.reply({ body: { ...view, state: 'Ready' } });
        case 'POST guest/checkout/confirmation':
          expect(++confirmed).to.equal(1);
          expect(req.body).to.deep.equal({ attemptId: 'original', shippingQuoteId: 'offer', totalMinor: 3625,
            currency: 'eur', financialHash: amounts.financialHash });
          return req.reply({ body: { ...view, state: 'Verifying' } });
        case 'GET guest/checkout':
          expect(accepted).to.equal(true);
          return req.reply({ body: { checkout: { ...view, state: 'PaymentVerified' } } });
        default: throw new Error('Unexpected guest request');
      }
    });
    return () => ({ starts, confirmed });
  }

  function begin() {
    cy.visit('/basket');
    cy.contains('button', 'Accept').click();
    cy.get('button[routerlink="/guest-checkout"]').click();
    cy.get(guest + ' button[mat-flat-button]').click();
  }
  function next() { cy.get(guest + ' [matStepperNext]:visible').last().click(); }

  it('copies selections explicitly, verifies, reviews both addresses and recovers pending payment without provider access', () => {
    const calls = install('new', 'de');
    begin();
    cy.get(guest + ' h1').should('contain', title.de);
    cy.get('[data-cy=copy]').click();
    next();
    cy.get(guest + ' input[type=email]').type(email, { log: false });
    cy.get(guest + ' fieldset button[mat-stroked-button]:visible').click();
    cy.get(guest + ' input[type=password]').type('12345678', { log: false });
    cy.get(guest + ' fieldset button[mat-flat-button]:visible').click();
    next();
    cy.get('app-purchase-address input[type=checkbox]').uncheck();
    [values, { ...values, street: 'Invoice 34' }].forEach((fields, i) => {
      for (const [field, value] of Object.entries(fields))
        cy.get('app-purchase-address').eq(i).find('[data-address=' + field + ']').type(value, { delay: 0, log: false });
    });
    cy.get('[data-cy=quote]').click();
    next();
    cy.get('app-address-review').should('contain', values.street).and('contain', 'Invoice 34');
    cy.get('[data-cy=accept]').should('be.disabled');
    cy.then(() => expect(calls()).to.deep.equal({ starts: 0, confirmed: 0 }));
    cy.get('[data-cy=consent]').check();
    cy.get('[data-cy=accept]').click();
    cy.wrap(null).should(() => expect(calls()).to.deep.equal({ starts: 1, confirmed: 1 }));
    cy.reload();
    cy.get(guest + ' [role=status]').should('contain', paid.de);
    cy.then(() => expect(calls()).to.deep.equal({ starts: 1, confirmed: 1 }));
    cy.get('#stripe-js').should('not.exist');
    cy.window().then(win => {
      const persisted = JSON.stringify([win.localStorage, win.sessionStorage]);
      for (const secret of [email, '12345678', 'Invoice 34', values.street])
        expect(persisted.includes(secret)).to.equal(false);
    });
  });
  for (const lang of ['fa', 'ar'] as const) {
    it('restores a verified purchase read-only in ' + lang, () => {
      const calls = install('resume', lang);
      cy.viewport(390, 844);
      cy.visit('/guest-checkout');
      cy.contains('button', 'Accept').click();
      cy.get('html').should('have.attr', 'dir', 'rtl');
      cy.get(guest + ' h1').should('contain', title[lang]);
      cy.get(guest + ' [role=status]').should('contain', paid[lang]);
      cy.then(() => expect(calls()).to.deep.equal({ starts: 0, confirmed: 0 }));
    });
  }
  it('keeps a disabled guest checkout unavailable', () => {
    install('paused');
    cy.visit('/guest-checkout');
    cy.get(guest).should('contain', 'Guest checkout unavailable');
    cy.get(guest + ' input').should('not.exist');
  });
  it('stops on a cross-tab basket conflict without automatically overwriting', () => {
    install('stale');
    begin();
    cy.get('[data-cy=copy]').click();
    cy.get(guest + ' [role=alert]').should('contain', 'Review again');
    cy.get('[data-cy=copy]').should('be.disabled');
  });
  it('clears private controls on expired guest authority', () => {
    install('expired');
    begin();
    cy.get(guest + ' [role=alert]').should('contain', 'Session expired');
    cy.get('[data-cy=copy]').should('not.exist');
  });

  it('requires complete registered billing and re-quotes changes without entering guest checkout', () => {
    let quotes = 0;
    cy.intercept('**/api/**', req => {
      const path = new URL(req.url).pathname.slice(5);
      if (path === 'checkout/shipping-quotes' && req.method === 'POST') {
        expect(req.body.shipToAddress).to.deep.equal(values);
        const street = ++quotes === 1 ? 'Invoice 34' : 'Invoice 56';
        expect(req.body.billToAddress).to.deep.equal({ ...values, street });
        return req.reply({ body: { ...amounts, id: 'offer' + quotes, requestKey: 'fixture' + quotes, ruleVersion: '1',
          service: 'standard', deliveryMethodId: 1, expiresAt: new Date(Date.now() + 600000).toISOString(),
          lines: [{ productId: 1, variantId: 7, quantity: 1, unitPriceMinor: 3000 }] } });
      }
      expect(req.method).to.equal('GET');
      expect(path.startsWith('guest/')).to.equal(false);
      switch (path) {
        case 'basket': return req.reply({ body: basket });
        case 'account/currentuser': return req.reply({ body: { id: 42, email, emailConfirmed: true, role: 'Member', token: 'fixture' } });
        case 'account/address': return req.reply({ body: values });
        case 'checkout/payment-configuration': return req.reply({ statusCode: 503, body: {} });
        case 'checkout/availability': return req.reply({ body: { canStart: false } });
        case 'checkout/shipping-mode': return req.reply({ body: { requiresQuote: true } });
        case 'localization/version': return req.reply({ body: { version: 1 } });
        case 'localization/en': return req.reply({ body: { culture: 'en', version: 1, entries: {} } });
        case 'shop/currency': return req.reply({ body: { currency: 'eur' } });
        default: return req.reply({ body: [] });
      }
    });
    cy.visit('/basket', { onBeforeLoad(win) {
      win.localStorage.setItem('token', JSON.stringify('fixture'));
      win.localStorage.setItem('basket_id', JSON.stringify(basket.id));
      win.localStorage.setItem('ls-lang', JSON.stringify({ code: 'en', dir: 'ltr', source: 'user' }));
    } });
    cy.contains('button', 'Decline').click();
    cy.get('button[routerLink="/guest-checkout"]').should('not.exist');
    cy.get('button[routerLink="/checkout"]').click();
    const advance = 'app-checkout-address button[cdkStepperNext]';
    cy.get(advance).should('be.enabled');
    cy.get('app-purchase-address input[type=checkbox]').uncheck();
    cy.get(advance).should('be.disabled');
    for (const [field, value] of Object.entries({ ...values, street: 'Invoice 34' }))
      cy.get('app-purchase-address [data-address=' + field + ']').type(value, { delay: 0, log: false });
    cy.get(advance).click();
    cy.get('app-checkout-shipping-quote button').click();
    cy.get('app-checkout-delivery button[cdkStepperPrevious]').click();
    cy.get('app-purchase-address [data-address=street]').clear().type('Invoice 56', { log: false });
    cy.get(advance).click();
    cy.get('app-checkout-delivery button[cdkStepperNext]').should('be.disabled');
    cy.get('app-checkout-shipping-quote button').click();
    cy.get('app-checkout-delivery button[cdkStepperNext]').click();
    cy.get('app-address-review').should('contain', values.street).and('contain', 'Invoice 56');
    cy.then(() => expect(quotes).to.equal(2));
  });
});
