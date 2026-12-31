// Only for the opt-in A6 provider harness. Never allow a replacement start on resume.
export function watchStarts(expected:0|1) {
  let legacy=0, quoted=0;
  cy.intercept({method:'POST',pathname:'/api/checkout'},()=>{
    legacy++;
    throw new Error('Unexpected unquoted checkout start');
  });
  cy.intercept({method:'POST',pathname:'/api/checkout/quoted'},req=>{
    quoted++;
    if (quoted>expected) throw new Error('Unexpected additional quoted checkout start');
    expect(req.body.purchase.shipToAddress.countryCode).eq('DE');
    expect(req.body.quote).to.include({currency:'eur',service:'standard'});
    req.continue(res=>{
      expect(res.statusCode).eq(200);
      expect(res.body.shippingQuoteId).eq(req.body.quote.id);
      expect(res.body.total).eq(req.body.quote.total);
    });
  }).as('prepare');
  return ()=>{
    expect(legacy,'legacy starts').eq(0);
    expect(quoted,'quoted starts').eq(expected);
  };
}

export function reviewDelivery(fresh:boolean) {
  cy.intercept('GET','**/api/account/address').as('address');
  if (!fresh) {
    cy.intercept('POST','**/api/checkout/shipping-quotes',()=>{
      throw new Error('A retained purchase must use its saved shipping quote');
    });
  }
  cy.contains('button',/Proceed to checkout/i).click();
  // The HTTP response can arrive before Angular hydrates the address signal.
  // Wait for that write before clearing the first field, or it can overwrite the edit.
  cy.wait('@address').then(({response}) => {
    expect(response?.statusCode).to.be.oneOf([200,204]);
    if (response?.statusCode === 200 && response.body?.firstName)
      cy.get('app-checkout-address app-text-input input').first().should('have.value', response.body.firstName);
  });
  const address=['Synthetic','Buyer','Test Street 12','Test City','Test State','10000','DE'];
  if (fresh) cy.get('app-checkout-address app-purchase-address input[type=checkbox]').should('be.checked');
  cy.get('app-checkout-address app-text-input input').should('have.length',address.length).each((input,index)=>{
    // Focus floats the Material label out of the empty country field.
    cy.wrap(input).should('be.visible').focus().should('have.focus');
    cy.wrap(input).clear().type(address[index]).should('have.value',address[index]);
  });
  cy.contains('button',/Go to delivery/i).click();
  const panel='app-checkout-shipping-quote';
  if (fresh) {
    cy.get('app-checkout-delivery button[cdkStepperNext]').should('be.disabled');
    cy.contains(panel+' button',/Accept shipping cost/i).should('be.enabled').click();
    cy.contains(panel+' button',/Shipping cost accepted/i).should('be.disabled');
  } else {
    cy.contains(panel+' [role=status]',/Saved shipping price/i).should('be.visible');
  }
  cy.contains('app-checkout-delivery button',/Go to review/i).should('be.enabled').click();
  cy.contains('app-checkout-review button',/Go to payment/i).should('be.enabled').click();
}

// The parent's document cannot read a hosted card field. Keep browser security
// enabled and send native keys only while the intended Stripe iframe has focus.
export function enterTestCard(card: string) {
  const panel = 'app-checkout-payment';
  cy.get(panel+' input').first().focus().type('Synthetic Buyer');
  const fields = [card, '1234', '123'];
  fields.forEach((value, index) => {
    const field = () => cy.get(panel+' .stripe-element', {timeout: 20000}).eq(index);
    const frame = () => field().find('iframe').should('have.length', 1).should('be.visible');
    const active = ($el: JQuery<HTMLIFrameElement>) => {
      const current = $el[0];
      expect(new URL(current.src).origin, 'Stripe field origin').eq('https://js.stripe.com');
      expect(current.ownerDocument.activeElement === current, 'focused hosted field').eq(true);
    };
    frame().should(el => {
      expect(new URL(el[0].src).origin).eq('https://js.stripe.com');
    });
    if (index === 0) cy.press(Cypress.Keyboard.Keys.TAB);
    else frame().then(el => {
      if (el[0].ownerDocument.activeElement !== el[0]) cy.press(Cypress.Keyboard.Keys.TAB);
    });
    for (const digit of value) {
      frame().should(active);
      cy.press(digit, {log:false});
    }
    field().should('have.class', 'StripeElement--complete');
  });
  cy.contains('button', /Submit order/i).should('be.enabled');
}
