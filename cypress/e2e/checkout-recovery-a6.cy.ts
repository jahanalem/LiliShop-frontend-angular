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
