// Static production app. Every API call is intercepted and no payment service is used.
describe('C2a order cancellation', {scrollBehavior:'center'}, () => {
  function visit(language: 'en' | 'fa', conflict = false) {
    const commands: unknown[] = [];
    let accepted = false;
    cy.intercept('**/api/**', request => {
      const path = new URL(request.url).pathname.split('/api/')[1];
      if (request.method === 'POST' && path === 'orders/7001/cases') {
        commands.push(request.body);
        expect(request.body.expectedOrderRevision).to.equal(9);
        expect(request.body.items).to.deep.equal([{orderItemId:31, quantity:1}]);
        expect(request.body.commandId).to.be.a('string');
        if (conflict) return request.reply({statusCode:409, body:{}});
        accepted = true;
        if (commands.length === 1) return request.reply({statusCode:503, body:{}});
        expect(commands).to.have.length(2);
        expect(request.body).to.deep.equal(commands[0]);
        return request.reply({body:{caseId:'case-1', revision:1}});
      }
      if (request.method !== 'GET') throw new Error('Unexpected API write');
      switch (path) {
        case 'account/currentuser':
          return request.reply({body:{id:1, token: 'synthetic-only', displayName:'Test', email:'buyer@example.invalid', role:'Member'}});
        case 'shop/currency':
          return request.reply({body:{currency:'eur'}});
        case 'localization/version':
          return request.reply({body:{version:1}});
        case 'localization/' + language:
          return request.reply({body:{culture:language, version:1,
            entries: language === 'fa' ? {'Operations.CaseOrder':'لغو سفارش'} : {}}});
        case 'orders/7001':
          return request.reply({body:{
            id:7001, hasAfterSaleAccount:true, status:'Paid', currency:'eur', subtotal:20, shippingPrice:4, total:24,
            orderDate:'2026-12-01T10:00:00Z', shipToAddress:{firstName:'Test', lastName:'Buyer', countryCode:'DE'},
            orderItems:[{productId:1, productName:'Book', quantity:2, price:10, lineGross:20, pictureUrl:'/favicon.ico'}],
          }});
        case 'orders/7001/invoice':
          return request.reply({body:{orderId:7001, invoiceNumber:'C1-7001', issueDate:'2026-12-02'}});
        case 'orders/7001/after-sales':
          return request.reply({body:{
            orderRevision:accepted ? 10 : 9, canCancel:!accepted,
            lines:[{orderItemId:31, name:'Book', purchased:2, dispatched:1, cancelled:accepted ? 1 : 0,
              pending:0, available:accepted ? 0 : 1}],
            cases:accepted ? [{id:'case-1', receivedAt:'2026-12-02T10:00:00Z', state:'Cancelled', remedy:'Outstanding',
              items:[{orderItemId:31,quantity:1,released:0}],messages:[]}] : [],
          }});
        default: return request.reply({body:[]});
      }
    });
    cy.visit('/orders/7001', {onBeforeLoad(win) {
      win.localStorage.setItem('token', JSON.stringify('synthetic-only'));
      win.localStorage.setItem('ls-lang', JSON.stringify({code:language, dir:language === 'fa' ? 'rtl' : 'ltr', source:'user'}));
    }});
    cy.contains('button','Decline').click();
    cy.contains('C1-7001').should('be.visible');
    cy.get('app-after-sale-order').as('panel');
    return commands;
  }

  function submit() {
    cy.get('@panel').within(() => {
      cy.contains('mat-label','Quantity to cancel').click();
      cy.get('input[type=number]').type('2');
      cy.contains('mat-label','Reason for cancellation').click();
      cy.get('input[required]').type('Changed plans');
      cy.get('input[type=checkbox]').check();
      cy.contains('button', 'Request cancellation').should('be.disabled');
      cy.get('input[type=number]').clear().type('1');
      cy.contains('button', 'Request cancellation').click();
    });
  }

  it('replays the same command after lost acknowledgement and preserves invoice and totals', () => {
    const commands = visit('en');
    submit();
    cy.contains('button','Retry the same request').click();
    cy.get('@panel').should('contain.text','No refund issued').and('contain.text','Cancelled 1');
    cy.get('@panel').find('input[type=number]').should('not.exist');
    cy.get('.order-total').should('contain.text','24');
    cy.contains('C1-7001').should('be.visible').then(() => expect(commands).to.have.length(2));
  });

  it('clears stale choices without resubmitting', () => {
    const commands = visit('en', true);
    submit();
    cy.get('@panel').should('contain.text','Request rejected');
    cy.get('@panel').find('input[type=checkbox]').should('not.be.checked').then(() => expect(commands).to.have.length(1));
  });

  it('uses the Persian dictionary and RTL direction', () => {
    visit('fa');
    cy.get('@panel').should('contain.text','لغو سفارش').and('have.css','direction','rtl');
  });
});
