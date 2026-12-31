import { reviewDelivery, watchStarts } from '../provider/quoted-checkout';

describe('Quoted checkout contract before any hosted card operation', {scrollBehavior:'center'}, () => {
  for (const saved of [false, true]) {
    it(`accepts a German quote ${saved ? 'with' : 'without'} a saved address and blocks paused starts`,()=>{
      cy.intercept('**/api/**',req=>{
        if(req.method!=='GET') throw new Error('Unsupported request in the local quote fixture');
        const path=new URL(req.url).pathname;
        switch (path) {
          case '/api/account/currentuser':
            return req.reply({body:{id:1,displayName:'Synthetic',email:'synthetic@example.invalid',
              role:'Standard',emailConfirmed:true,token:'synthetic-only'}});
          case '/api/shop/currency': return req.reply({body:{currency:'eur'}});
          case '/api/localization/version': return req.reply({body:{version:1}});
          case '/api/localization/en': return req.reply({body:{culture:'en',version:1,entries:{
            'Basket.ProceedToCheckout':'Proceed to Checkout','Checkout.GoToDelivery':'Go to delivery',
            'Checkout.GoToReview':'Go to review','Checkout.GoToPayment':'Go to Payment',
            'Checkout.ShippingQuote.AcceptCost':'Accept shipping cost','Checkout.ShippingQuote.CostAccepted':'Shipping cost accepted'
          }}});
          case '/api/checkout/availability': return req.reply({body:{canStart:false}});
          case '/api/checkout/payment-configuration': return req.reply({statusCode:503,body:{}});
          default: return req.reply({body:[]});
        }
      });
      const basket = { id: 'paused-basket', items: [
        {id: 40, productVariantId: 41, productName: 'Raincoat', price: 40, quantity: 1, pictureUrl: '/favicon.ico'},
        {id: 36, productVariantId: 37, productName: 'Trench coat', price: 36, quantity: 1, pictureUrl: '/favicon.ico'}
      ]};
      let writes = 0;
      cy.intercept('GET', '**/api/basket?*', {body: basket});
      cy.intercept('POST', '**/api/basket', req => req.reply({body: req.body}));
      cy.intercept('GET', '**/api/account/address', saved ? {body: {
        firstName: 'Test', lastName: 'Buyer', street: 'Test Street 12', city: 'Test City', state: 'Test State', zipCode: '10000', countryCode: 'DE'
      }} : {statusCode:204});
      cy.intercept('GET', '**/api/checkout/shipping-mode', {body: {requiresQuote: true}});
      cy.intercept('POST', '**/api/checkout**', req => { writes++; req.reply({statusCode: 503, body: {code: 'checkout_paused'}}); });
      // A quote is allowed. All checkout and payment writes remain guarded by the intercept above.
      cy.intercept('POST', '**/api/checkout/shipping-quotes', {body: {
        id: 'synthetic', requestKey: 'synthetic-key', service: 'standard', deliveryMethodId: 1,
        ruleVersion: 'test', currency: 'eur', subtotal: 76, shipping: 6.25, total: 82.25,
        expiresAt: new Date(Date.now() + 600000).toISOString(),
        lines: basket.items.map(i => ({ productId: i.id, variantId: i.productVariantId, quantity: i.quantity, unitPriceMinor: i.price * 100 }))
      }}).as('offer');
      const noStarts=watchStarts(0);
      cy.visit('/basket',{onBeforeLoad(win){
        win.localStorage.setItem('token',JSON.stringify('synthetic-only'));
        win.localStorage.setItem('basket_id',JSON.stringify(basket.id));
        win.localStorage.setItem('ls-lang',JSON.stringify({code:'en',dir:'ltr',source:'user'}));
      }});
      cy.contains('button','Decline').click();
      reviewDelivery(true);
      cy.wait('@offer').then(({request})=>{
        expect(request.body).to.include({basketId:basket.id,service:'standard'});
        expect(request.body.shipToAddress.street).to.equal('Test Street 12');
        expect(request.body.shipToAddress.countryCode).to.equal('DE');
      });
      cy.get('app-order-totals').should('contain.text','€82.25');
      cy.contains('app-checkout-payment [role=status]', 'Checkout is temporarily unavailable').should('be.visible');
      cy.get('app-checkout-payment button[mat-raised-button]').should('be.disabled');
      cy.then(()=>{ noStarts(); expect(writes).to.equal(0); });
    });
  }
});
