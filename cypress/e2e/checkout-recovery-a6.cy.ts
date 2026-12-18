describe('A6 real HTTP and SQL status/recovery', () => {
  function visitAs(role: string, target: (fixture: any) => string) {
    return cy.task('a6Session', role, {log:false}).then((data: any) => {
      cy.visit(target(data.fixture), {onBeforeLoad(win) {
        win.localStorage.setItem('token',JSON.stringify(data.token));
        win.localStorage.setItem('ls-lang',JSON.stringify({code:'en',dir:'ltr',source:'user'}));
      }});
      return cy.wrap(data.fixture,{log:false});
    });
  }
  it('shows disabled card fields for a paused two-item checkout and retries without submitting', () => {
    const basket = { id: 'paused-basket', items: [
      {id: 40, productVariantId: 41, productName: 'Raincoat', price: 4000, quantity: 1, pictureUrl: '/favicon.ico'},
      {id: 36, productVariantId: 37, productName: 'Trench coat', price: 3600, quantity: 1, pictureUrl: '/favicon.ico'}
    ]};
    let writes = 0;
    cy.intercept('GET', '**/api/basket?*', {body: basket});
    cy.intercept('POST', '**/api/basket', req => req.reply({body: req.body}));
    cy.intercept('GET', '**/api/account/address', {body: {
      firstName: 'Test', lastName: 'Buyer', street: 'Test Street', city: 'Test City', state: 'Test State', zipCode: '10000', countryCode: 'DE'
    }});
    cy.intercept('GET', '**/api/checkout/shipping-mode', {body: {requiresQuote: true}});
    cy.intercept('GET', '**/api/checkout/availability').as('availability');
    cy.intercept('GET', '**/api/checkout/payment-configuration').as('paymentConfiguration');
    cy.intercept('POST', '**/api/checkout**', req => { writes++; req.reply({statusCode: 503, body: {code: 'checkout_paused'}}); });
    // A quote is allowed. All checkout and payment writes remain guarded by the intercept above.
    cy.intercept('POST', '**/api/checkout/shipping-quotes', {body: {
      id: 'synthetic', requestKey: 'synthetic-key', service: 'standard', deliveryMethodId: 1,
      ruleVersion: 'test', currency: 'eur', subtotal: 7600, shipping: 6.25, total: 7606.25,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      lines: basket.items.map(i => ({ productId: i.id, variantId: i.productVariantId, quantity: i.quantity, unitPriceMinor: i.price * 100 }))
    }});
    cy.task('a6Session', 'other', {log: false}).then((session: any) => {
      cy.visit('/basket', {onBeforeLoad(win) {
        win.localStorage.setItem('token', JSON.stringify(session.token));
        win.localStorage.setItem('basket_id', JSON.stringify(basket.id));
        win.localStorage.setItem('ls-lang', JSON.stringify({code: 'en', dir: 'ltr', source: 'user'}));
      }});
    });
    cy.get('button[routerLink="/checkout"]').click();
    cy.get('app-checkout-address button[cdkStepperNext]').should('be.enabled').click();
    cy.get('app-checkout-delivery mat-radio-button').should('not.exist');
    cy.contains('app-checkout-shipping-quote', 'Standard Delivery').should('be.visible');
    cy.get('app-checkout-delivery button[cdkStepperNext]').should('be.disabled');
    cy.contains('app-checkout-shipping-quote button', 'Accept shipping quote').click();
    cy.get('app-checkout-delivery button[cdkStepperNext]').should('be.enabled').click();
    cy.get('app-checkout-review').should('contain.text', 'Raincoat').and('contain.text', 'Trench coat');
    cy.get('app-order-totals').should('contain.text', '€6.25');
    cy.get('app-checkout-review button[mat-raised-button]').click();
    cy.get('app-order-totals').should('contain.text', '€7,606.25');
    cy.wait('@availability').its('response.body').should('deep.equal', {canStart: false});
    cy.contains('app-checkout-payment [role=status]', 'temporarily unavailable').should('be.visible');
    cy.wait('@paymentConfiguration').its('response.statusCode').should('eq', 503);
    cy.get('app-checkout-payment input').first().should('be.visible').and('be.disabled');
    cy.contains('app-checkout-payment .stripe-field-label', 'Card number').should('be.visible');
    cy.contains('app-checkout-payment .stripe-field-label', 'Expiry date').should('be.visible');
    cy.contains('app-checkout-payment .stripe-field-label', 'CVC').should('be.visible');
    cy.get('app-checkout-payment button[mat-raised-button]').should('be.disabled');
    cy.contains('app-checkout-payment button', 'Check availability').click();
    cy.wait('@availability').its('response.body').should('deep.equal', {canStart: false});
    cy.wait('@paymentConfiguration').its('response.statusCode').should('eq', 503);
    cy.get('app-checkout-payment').should('not.contain.text', 'Resume saved checkout');
    cy.get('app-checkout-payment button[mat-raised-button]').should('be.disabled');
    cy.get('body').should('not.contain.text', 'Http failure response');
    cy.then(() => {
      expect(writes).to.eq(0);
    });
  });
  it('opens direct checkout status and reloads without another payment request', () => {
    let writes=0;
    cy.intercept('POST','**/api/checkout**', req => {writes++;req.continue();});
    visitAs('owner', f=>`/checkout/success?checkout=${f.checkoutId}`);
    cy.get('app-checkout-success [role=status]').first().should('contain.text','Payment received');
    cy.reload();
    cy.get('app-checkout-success [role=status]').first().should('contain.text','Payment received');
    cy.then(()=>expect(writes).to.eq(0));
  });
  it('recovers after an interrupted status read without submitting another payment', () => {
    let writes = 0;
    cy.intercept('POST', '**/api/checkout**', req => { writes++; req.continue(); });
    let offline = true;
    cy.intercept('GET', '**/api/checkout/*', req => {
      // Keep the connection down through any browser retry until the error is visible.
      req.alias = offline ? 'interrupted' : 'recovered';
      if (offline) req.destroy();
      else req.continue();
    });
    visitAs('owner', f => '/checkout/success?checkout=' + f.checkoutId);
    cy.wait('@interrupted').should('have.property', 'error');
    cy.get('app-checkout-success [role=status]').first().should('contain.text', 'Payment status is unavailable');
    cy.get('app-checkout-success').should('not.contain.text', 'Payment received');
    cy.then(() => { offline = false; });
    cy.reload();
    cy.wait('@recovered').its('response.statusCode').should('eq', 200);
    cy.get('app-checkout-success [role=status]').first().should('contain.text', 'Payment received');
    cy.then(() => expect(writes).to.eq(0));
  });
  it('another customer receives no payment or processing evidence', () => {
    cy.intercept('GET','**/api/checkout/*').as('status');
    visitAs('other',f=>`/checkout/success?checkout=${f.checkoutId}`);
    cy.wait('@status').its('response.statusCode').should('eq',404);
    cy.get('body').should('not.contain.text','Payment received.');
  });
  it('uses real SuperAdmin revision/reason retry and displays the persisted audit', () => {
    cy.intercept('POST','**/api/fulfillment/*/retry').as('retry');
    visitAs('owner',f=>`/admin/fulfillment/${f.blockedHandoff}`);
    cy.get('#operator-reason').scrollIntoView().should('be.visible');
    cy.contains('button','Retry processing').should('be.disabled');
    cy.contains('mat-label', 'Reason for retry or worker change').click();
    cy.get('#operator-reason').should('have.focus').type('A6 browser investigated synthetic failure');
    cy.contains('button','Retry processing').click();
    cy.wait('@retry').its('response.statusCode').should('eq',200);
    cy.get('#operator-reason').should('have.value', '');
    cy.contains('button','Retry processing').should('be.disabled');
    cy.contains('app-fulfillment a', 'View recorded history').click();
    cy.location('pathname').should('eq', '/admin/operations/audit');
    cy.get('app-operations-list tbody .reason').should('contain.text', 'A6 browser investigated synthetic failure');
    cy.reload();
    cy.get('app-operations-list tbody .reason').should('contain.text', 'A6 browser investigated synthetic failure');
  });
  it('anonymous direct status remains protected by the real auth guard', () => {
    cy.clearAllCookies();
    cy.visit('/checkout/success?checkout=00000000-0000-0000-0000-000000000001',{onBeforeLoad(win){win.localStorage.clear();win.sessionStorage.clear();}});
    cy.location('pathname').should('eq','/account/login');
    cy.get('app-checkout-success').should('not.exist');
  });
});
