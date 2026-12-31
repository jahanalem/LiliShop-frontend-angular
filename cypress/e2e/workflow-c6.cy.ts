// The optional C6 bridge proxies only GET workflow routes to WorkflowSqlTests.
// All other API calls stay synthetic, including authentication and legacy widgets.
describe('C6 integrated work',{scrollBehavior:'center'},()=>{
  const id=Number(Cypress.expose('c6Order'));
  const integrated=id>0 ? it : it.skip;

  function visit(owner:boolean,language:'en'|'de'|'fa',bridge:boolean) {
    let reads=0;
    cy.intercept('**/api/**',req=>{
      const path=new URL(req.url).pathname.split('/api/')[1];
      if (req.method!=='GET') throw new Error('Unexpected API write');
      if (owner && path.startsWith('operations/')) throw new Error('Private endpoint requested');
      if (path.endsWith('/workflow')) {
        req.alias='workflow';
        if (bridge) return req.continue();
        if (++reads===1) return req.reply({body:{filter:'Held',page:0,total:0,
          enabled:false,asOf:new Date().toISOString(),rows:[]}});
        return req.reply({statusCode:503,body:{}});
      }
      switch (path) {
        case 'account/currentuser':
          return req.reply({body:{id:3,token:'synthetic-only',displayName:'Test',email:'test@example.invalid',role:owner?'Member':'SuperAdmin'}});
        case 'authorization/policies/':
        case 'authorization/policies':
          return req.reply({body:{RequireSuperAdminRole:['SuperAdmin'],RequireAtLeastAdminPanelViewerRole:['SuperAdmin']}});
        case 'shop/currency': return req.reply({body:{currency:'eur'}});
        case 'localization/version': return req.reply({body:{version:1}});
        case 'localization/'+language: return req.reply({body:{culture:language,version:1,entries:
          language==='de'?{'Operations.FlowWork':'Aufgabenübersicht'}:language==='fa'?
            {'Operations.FlowProgress':'روند سفارش','Operations.FlowHeld':'مبلغی برای بازپرداخت کنار گذاشته شده و هنوز پرداخت نشده است.'}:{}}});
        case 'orders/'+id:
          return req.reply({body:{id,hasAfterSaleAccount:true,status:'PaymentReceived',currency:'eur',
            subtotal:53.75,shippingPrice:6.25,total:60,orderDate:'2026-01-01',shipToAddress:{countryCode:'DE'},orderItems:[]}});
        case 'orders/'+id+'/after-sales': return req.reply({body:{canCancel:false,lines:[],cases:[]}});
        case 'orders/'+id+'/financial-progress':return req.reply({body:{hasOutstandingReservation:true}});
        case 'orders/'+id+'/returns':return req.reply({body:{balances:[],cases:[]}});
        case 'operations/orders/'+id:
          return req.reply({body:{id,orderDate:'2026-01-01',status:'PaymentReceived',flowVersion:1,
            checkoutId:'synthetic',attemptId:'synthetic',lines:[],
            money:{currency:'eur',complete:true,subtotal:53.75,shipping:6.25,total:60,snapshotState:'Captured'}}});
        case 'operations/orders/'+id+'/shipments':
          return req.reply({body:{orderId:id,revision:1,lines:[],parcels:[],history:[]}});
        case 'operations/refunds/'+id:
          return req.reply({body:{orderId:id,revision:'r1',submission:false,reconciliation:false,
            adjustments:[],history:[],external:[],capturedMinor:6000,heldMinor:1999,successfulMinor:0,
            externalMinor:500,rawRemainingMinor:3501}});
        default:return req.reply({body:[]});
      }
    });
    cy.visit(owner?'/orders/'+id:'/admin/operations/workflow?filter=Held&page=0',{onBeforeLoad(win) {
      win.localStorage.setItem('token',JSON.stringify('synthetic-only'));
      win.localStorage.setItem('ls-lang',JSON.stringify({code:language,dir:language==='fa'?'rtl':'ltr',source:'user'}));
    }});
    cy.contains('button','Decline').click();
  }

  it('distinguishes paused stored work from unavailable work on a small German screen',()=>{
    cy.viewport(390,844);
    visit(false,'de',false);
    cy.contains('h1','Aufgabenübersicht');
    cy.contains('Processing is paused');
    cy.get('.workflow h2').should('contain','0');
    cy.get('app-ops-nav nav').then(nav=>expect(nav[0].scrollWidth).to.be.at.most(nav[0].clientWidth+1));
    cy.get('[data-cy=work-filter]').select('Overdue');
    cy.get('.workflow [role=alert]').should('exist');
    cy.get('.workflow h2').should('not.exist');
  });

  integrated('reads a real reserved obligation through SQL and returns to the selected queue after reload',()=>{
    visit(false,'en',true);
    cy.wait('@workflow').its('response.body.total').should('equal',1);
    cy.get('[data-cy=work-item]').should('have.length',1).and('contain',String(id));
    cy.get('[data-cy=open-work]').click();
    cy.location('pathname').should('eq','/admin/operations/refunds');
    cy.location('search').should('contain','order='+id);
    cy.reload();
    cy.contains('a','Back to filtered work').click();
    cy.location('search').should('contain','filter=Held');
    cy.get('[data-cy=work-item]').should('contain',String(id));
    cy.go('back');
    cy.location('pathname').should('eq','/admin/operations/refunds');
  });

  integrated('connects the filtered staff queue, scoped order overview and document desk',()=>{
    visit(false,'en',true);
    cy.wait('@workflow');
    cy.get('[data-cy=work-item] a').first().click();
    cy.wait('@workflow').then(r=>{
      expect(r.request.url).to.include('/operations/orders/'+id+'/workflow');
      expect(r.response?.body.reserved).to.equal(true);
    });
    cy.get('app-order-workflow').should('contain','Payment is still outstanding');
    cy.get('app-order-workflow a[href*="corrections"]').should('have.attr','href')
      .and('contain','order='+id).and('contain','wf=Held');
    cy.contains('a','Back to filtered work').click();
    cy.get('[data-cy=work-filter]').should('have.value','Held');
  });

  integrated('uses the owner projection for Persian progress without provider evidence or staff controls',()=>{
    cy.viewport(390,844);
    visit(true,'fa',true);
    cy.wait('@workflow').then(r=>{
      expect(r.response?.body.orderId).to.equal(id);
      expect(r.response?.body.credits[0].grossMinor).to.equal(1999);
      expect(JSON.stringify(r.response?.body)).not.to.match(/stripe_http|re_manual|actorId/);
    });
    cy.get('html').should('have.attr','dir','rtl');
    cy.get('app-order-workflow').should('contain','روند سفارش').and('contain','هنوز پرداخت نشده است');
    cy.get('app-order-workflow strong bdi').should('exist');
    cy.get('app-order-workflow a[href*="/admin"]').should('not.exist');
    cy.get('app-order-workflow button').last().click();
    cy.focused().should('have.id','order-documents');
  });
});
