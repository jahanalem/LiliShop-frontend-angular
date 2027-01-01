// Static production app only. No account, payment, notification or other external API operations.
describe('C2b intake and operations', {scrollBehavior:'center'}, () => {
  function visit(language:'de'|'fa'|'en', role?:'SuperAdmin'|'Member') {
    const row = {id:'12345678-0000-4000-8000-012345678900',reference:'test-receipt',state:'Unmatched',
      receivedAt:'2026-12-01T10:00:00Z',kind:'Withdrawal',route:'Withdrawal',urgent:true,mailReview:true};
    const sent:unknown[] = [];
    let matched = false;
    cy.intercept('**/api/**', request => {
      const path = new URL(request.url).pathname.split('/api/')[1];
      if (request.method==='POST') {
        if (!role && path === 'withdrawals') {
          expect(request.body).to.include({kind:'Withdrawal',confirmed:true,statement:'Test <b>only</b>',contract:''});
          sent.push(request.body);
          if (sent.length===1) return request.reply({statusCode:503,body:{}});
          expect(request.body).to.deep.equal(sent[0]);
        } else if (role==='Member' && path==='orders/7001/returns') {
          expect(request.body.kind).to.equal('Defect');
          expect(request.body.items).to.deep.equal([{shipmentId:'parcel',orderItemId:31,quantity:1}]);
        } else if (role==='SuperAdmin' && path==='operations/returns/'+row.id+'/decision') {
          expect(request.body).to.include({action:'Match',verified:true,orderId:7001,expectedRevision:1});
          matched = true;
        } else throw new Error('Unexpected API write');
        return request.reply({statusCode:201,body:{reference:row.reference,receivedAt:row.receivedAt}});
      }
      if (request.method!=='GET') throw new Error('Unexpected method');
      switch (path) {
        case 'account/currentuser':
          return request.reply({body:role ? {id:3, token: 'synthetic-only',displayName:'Test',email:'test@example.invalid',role} : null});
        case 'authorization/policies/':
        case 'authorization/policies':
          return request.reply({body:{RequireSuperAdminRole:['SuperAdmin'], RequireAtLeastAdminPanelViewerRole:['SuperAdmin']}});
        case 'shop/currency': return request.reply({body:{currency:'eur'}});
        case 'localization/version': return request.reply({body:{version:1}});
        case 'localization/'+language:
          return request.reply({body:{culture:language,version:1,entries:language==='de'
            ? {'Operations.RWithdraw':'Vertrag widerrufen','Operations.RConfirm':'Widerruf bestätigen'}
            : language==='fa' ? {'Operations.RConfirm':'تأیید انصراف'} : {}}});
        case 'withdrawals/content/'+language:
          return request.reply({body:{enabled:true,voluntary:false,content:'Example only',revision:'test'}});
        case 'orders/7001':
          return request.reply({body:{id:7001,hasAfterSaleAccount:true,status:'Paid',currency:'eur',
            subtotal:20,shippingPrice:4,total:24,orderDate:row.receivedAt,shipToAddress:{countryCode:'DE'},
            orderItems:[{productId:1,productName:'Book',quantity:2,price:10,lineGross:20,pictureUrl:'/favicon.ico'}]}});
        case 'orders/7001/after-sales': return request.reply({body:{canCancel:false,lines:[],cases:[]}});
        case 'orders/7001/returns':
        case 'operations/orders/7001/returns':
          return request.reply({body:{balances:[{orderItemId:31,shipmentId:'parcel',name:'Book',dispatched:2,available:2}],cases:[]}});
        case 'operations/returns': return request.reply({body:[row]});
        case 'operations/returns/'+row.id:
          return request.reply({body:{...row,...(matched && {orderId:7001,state:'Escalated'}),revision:matched?2:1,channel:'Public',
            history:[],evidence:[],items:[],notices:[],deadlines:{basis:'DeliveryUnknown'},original:{full:true,name:'Example'}}});
        default: return request.reply({body:[]});
      }
    });
    cy.visit(role==='Member'?'/orders/7001':role?'/admin/operations/returns':'/withdrawal',{onBeforeLoad(win) {
      if (role) win.localStorage.setItem('token',JSON.stringify('synthetic-only'));
      win.localStorage.setItem('ls-lang',JSON.stringify({code:language,dir:language==='fa'?'rtl':'ltr',source:'user'}));
    }});
    cy.contains('button','Decline').click();
  }
  for (const language of ['de','fa'] as const) {
    it('reviews a public submission and retries safely in '+language, () => {
      cy.viewport(390,844);
      visit(language);
      cy.get('html').should('have.attr','dir',language==='fa'?'rtl':'ltr');
      cy.get('[data-cy=email]').type('test@example.invalid');
      cy.get('[data-cy=statement]').type('Test <b>only</b>');
      cy.get('[data-cy=review]').click();
      cy.get('app-declaration dd b').should('not.exist');
      cy.get('[data-cy=confirm]').should('contain.text',language==='de'?'Widerruf bestätigen':'تأیید انصراف').click();
      cy.get('app-declaration [role=alert]').should('exist');
      if (language === 'de') {
        cy.reload();
        cy.get('[data-cy=email]').clear().type('test@example.invalid');
        cy.get('[data-cy=statement]').clear().type('Test <b>only</b>');
        cy.get('[data-cy=review]').click();
      }
      cy.get('[data-cy=confirm]').click();
      cy.get('[data-cy=receipt]').should('contain','test-receipt');
    });
  }
  it('submits one defective unit from an order', () => {
    visit('en','Member');
    cy.get('[data-cy=kind]').select('Defect');
    cy.get('[data-cy=full]').uncheck();
    cy.get('app-declaration input[type=number]').type('1');
    cy.get('[data-cy=review]').click();
    cy.get('[data-cy=confirm]').click();
    cy.get('[data-cy=receipt]').should('contain','No refund is confirmed');
  });
  it('opens the unmatched queue and records a verified match', () => {
    visit('en','SuperAdmin');
    cy.get('[data-cy=case]').click();
    cy.get('[data-cy=action]').select('Match');
    cy.get('section.panel input[type=number]').type('7001');
    cy.get('section.panel input[maxlength=300]').type('Synthetic evidence');
    cy.get('section.panel input[type=checkbox]').check();
    cy.contains('section.panel button','Save').click();
    cy.get('app-return-detail').should('contain','Further review needed');
  });
});
