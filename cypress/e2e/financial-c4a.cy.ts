// Static production app, synthetic account and fully intercepted HTTP.
describe('C4a financial operations', {scrollBehavior:'center'}, () => {
  function visit(language:'en'|'de'|'fa', owner=false, stale=false, held=false) {
    const sent:unknown[]=[];
    const block = language==='de' ? 'source_review' : null;
    const source = {budget:{component:'Units',sourceOrdinal:0,rateBps:1900,originalMinor:2000,
      creditedMinor:0,available:[{firstUnit:0,quantity:1,remainingMinor:2000}]},
      orderItemId:31,invoiceLineId:null,name:'Book',purchased:1,listUnitMinor:2100,unitMinor:2000,productDiscountMinor:100,
      orderDiscountMinor:0,originalNetMinor:1681,originalTaxMinor:319};
    cy.intercept('**/api/**', req=>{
      const path = new URL(req.url).pathname.split('/api/')[1];
      if (owner && path.startsWith('operations/')) throw new Error('Private endpoint requested');
      if (req.method==='POST') {
        if (owner) throw new Error('Unexpected customer write');
        if (held && path==='operations/finance/7001/held/withdraw') {
          expect(req.body).to.include({expectedRevision:'current',reason:'Approved',withdrawalReference:'Written proof'});
          held=false;
          return req.reply({body:{eventId:2,action:'Withdrawn'}});
        }
        if (path==='operations/finance/7001/authorize') {
          expect(req.body.expectedRevision).to.equal('current');
          expect(req.body.previewHash).to.equal('allocation');
          expect(req.body.actorId).to.equal(undefined);
          expect(req.body.amountMinor).to.equal(undefined);
          expect(req.body.remedy.selections[0]).to.include({amountMinor:100,firstUnit:0,component:'Price'});
          if (stale) return req.reply({statusCode:409,body:{code:'review_again'}});
          sent.push(req.body);
          if (sent.length===1) return req.reply({statusCode:503,body:{}});
          expect(req.body).to.deep.equal(sent[0]);
          return req.reply({body:{eventId:1,action:'Authorized'}});
        }
        const preview = path==='operations/finance/7001/preview';
        if (!preview && path!=='operations/finance/7001/review') throw new Error('Unexpected write');
        const view = {orderId:7001,revision:'current',enabled:true,reservationsEnabled:true,block:held?'already_reserved':block,
          voidableId:held?'held':null,
          cash:{capturedMinor:2000,successfulMinor:0,heldMinor:held?100:0,externalMinor:0,rawRemainingMinor:held?1900:2000,displayRemainingMinor:held?1900:2000},
          sources:block?[]:[source],cases:[],history:held?[{id:'held',remedyKey:'original',kind:'Concession',cashState:'Reserved',
            accountingState:'Review',documentState:'Review',cashMinor:100,approvedAt:'2026-01-01',items:[]}]:[],events:[],urgent:false};
        return req.reply({body:{view,previewHash:preview?'allocation':null,totalMinor:100,
          items:preview?[{selection:req.body.selections[0],grossMinor:100,netMinor:84,taxMinor:16,rateBps:1900,
            productDiscountMinor:0,orderDiscountMinor:0}]:[]}});
      }
      if (req.method!=='GET') throw new Error('Unexpected method');
      switch (path) {
        case 'account/currentuser':
          return req.reply({body:{id:3, token: 'synthetic-only',displayName:'Test',email:'test@example.invalid',role:owner?'Member':'SuperAdmin'}});
        case 'authorization/policies/':
        case 'authorization/policies':
          return req.reply({body:{RequireSuperAdminRole:['SuperAdmin'], RequireAtLeastAdminPanelViewerRole:['SuperAdmin']}});
        case 'shop/currency': return req.reply({body:{currency:'eur'}});
        case 'localization/version': return req.reply({body:{version:1}});
        case 'localization/'+language:
          return req.reply({body:{culture:language,version:1,entries:language==='de'
            ? {'Operations.FTitle':'Finanzielle Anpassungen','Operations.Fsource_review':'Originalnachweise manuell prüfen.'} : language==='fa'
              ? {'Operations.FProgress':'مبلغی برای سفارش شما رزرو شده است. بازپرداخت هنوز تأیید نشده است.'} : {}}});
        case 'orders/7001':
          return req.reply({body:{id:7001,hasAfterSaleAccount:true,status:'Paid',currency:'eur',subtotal:20,
            shippingPrice:4,total:24,orderDate:'2026-01-01',shipToAddress:{countryCode:'DE'},
            orderItems:[{productId:3,productName:'Book',quantity:2,price:10,lineGross:20,pictureUrl:'/favicon.ico'}]}});
        case 'orders/7001/after-sales': return req.reply({body:{canCancel:false,lines:[],cases:[]}});
        case 'orders/7001/financial-progress':return req.reply({body:{hasOutstandingReservation:true}});
        case 'orders/7001/returns':return req.reply({body:{balances:[],cases:[]}});
        default:return req.reply({body:[]});
      }
    });
    cy.visit(owner?'/orders/7001':'/admin/operations/finance?order=7001',{onBeforeLoad(win) {
      win.localStorage.setItem('token',JSON.stringify('synthetic-only'));
      win.localStorage.setItem('ls-lang',JSON.stringify({code:language,dir:language==='fa'?'rtl':'ltr',source:'user'}));
    }});
    cy.contains('button','Decline').click();
  }
  function preview() {
    cy.get('[data-cy=kind]').select('Concession');
    cy.get('[data-cy=key]').type('fixture');
    cy.get('[data-cy=policy]').type('Synthetic');
    cy.get('[data-cy=reason]').type('Test');
    cy.get('[data-cy=amount]').type('100');
    cy.get('[data-cy=select]').click();
    cy.get('[data-cy=preview]').click();
    cy.get('[data-cy=result]').should('contain','VAT').and('contain','Book');
    cy.get('[data-cy=authorize]').should('be.disabled');
    cy.get('[data-cy=confirm]').check();
    cy.get('[data-cy=authorize]').click();
  }
  it('replays the exact reviewed request when the commit response is lost',()=>{
    visit('en');
    preview();
    cy.contains('button','Retry same request').click();
    cy.contains('[role=status]','Authorized').should('exist');
  });
  it('invalidates an authorization after a version conflict',()=>{
    visit('en',false,true);
    preview();
    cy.contains('Refresh and review again').should('exist');
    cy.get('[data-cy=authorize]').should('not.exist');
  });
  it('preserves German claim intake with incomplete historical evidence',()=>{
    visit('de');
    cy.contains('h1','Finanzielle Anpassungen').should('exist');
    cy.contains('Originalnachweise manuell prüfen').should('exist');
    cy.get('[data-cy=claim]').should('exist');
    cy.get('[data-cy=authorize]').should('not.exist');
  });
  it('requires evidence and explicit confirmation to withdraw an unsent reservation',()=>{
    visit('en',false,false,true);
    cy.contains('summary','Void unsent obligation').click().parent().within(()=>{
      cy.contains('strong','original').should('exist');
      cy.get('button').should('be.disabled');
      cy.get('input').eq(0).type('Written proof');
      cy.get('input').eq(1).type('Approved');
      cy.get('button').should('be.disabled');
      cy.get('input[type=checkbox]').check();
      cy.get('button').click();
    });
    cy.contains('[role=status]','Obligation withdrawn').should('exist');
  });
  it('displays a Persian reservation without private financial operations',()=>{
    cy.viewport(390,844);
    visit('fa',true);
    cy.get('html').should('have.attr','dir','rtl');
    cy.get('app-order-returns').should('contain','بازپرداخت هنوز تأیید نشده است');
    cy.get('[data-cy=preview]').should('not.exist');
  });
});
