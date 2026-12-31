// Static app and synthetic HTTP records only. Never allow a provider or payment write.
describe('C4b refunds',{scrollBehavior:'center'},()=>{
  function visit(language:'en'|'de'|'fa',scenario:'submit'|'stale'|'replace'|'match'|'paused'|'customer') {
    const owner = scenario==='customer';
    const sent:unknown[]=[];
    const action = scenario==='match'?'Match':scenario==='replace'?'Replace':'Submit';
    let saved = false;
    cy.intercept('**/api/**',req=>{
      const path = new URL(req.url).pathname.split('/api/')[1];
      if (owner && path.startsWith('operations/')) throw new Error('Private endpoint requested');
      if (req.method==='POST') {
        if (owner || scenario==='paused' || path!=='operations/refunds/7001/decisions')
          throw new Error('Unexpected write');
        expect(req.body).to.deep.equal({commandId:req.body.commandId,expectedRevision:'v7',action,
          adjustmentId:'a7',reason:'Proof XYZ',...(scenario==='match'?{externalId:'local-proof'}:{})});
        expect(req.body.commandId).to.be.a('string').and.not.to.be.empty;
        sent.push(req.body);
        if (scenario==='stale') return req.reply({statusCode:409,body:{}});
        if (scenario==='submit' && sent.length===1) return req.reply({statusCode:503,body:{}});
        expect(req.body).to.deep.equal(sent[0]);
        saved = true;
        return req.reply({body:{eventId:8,action}});
      }
      if (req.method!=='GET') throw new Error('Unexpected method');
      switch(path) {
        case 'operations/refunds/7001': {
          const state = saved ? scenario==='submit' ? 'Queued' : scenario==='replace' ? 'Prepared' : 'Succeeded'
            : scenario==='paused' ? 'Uncertain' : scenario==='replace' ? 'Failed' : 'Prepared';
          const attempt = {id:'attempt-7',number:1,amountMinor:4000,state,sendCount:0};
          return req.reply({body:{orderId:7001,revision:saved?'v8':'v7',submission:scenario!=='paused',reconciliation:true,
            capturedMinor:6000,heldMinor:4000,successfulMinor:0,externalMinor:scenario==='paused'?3000:0,
            rawRemainingMinor:scenario==='paused'?-1000:2000,issue:scenario==='paused'?'negative_headroom':null,
            repayBy:'2026-11-18',history:[],adjustments:[{id:'a7',reference:'ABC',cashState:'Reserved',
              cashMinor:4000,documentState:'Review',actions:saved?[]:[action],attempts:[attempt]}],
            external:scenario==='match'?[{...attempt,id:'local-proof',number:null,state:'External',providerReference:'…test001',providerState:'succeeded'}]:[]}});
        }
        case 'orders/7001/refunds':
          return req.reply({body:[{reference:'r1',state:'Confirmed',amountMinor:1999},
            {reference:'r2',state:'Uncertain',amountMinor:100}]});
        case 'account/currentuser':
          return req.reply({body:{id:3,token:'synthetic-only',displayName:'Test',email:'test@example.invalid',role:owner?'Member':'SuperAdmin'}});
        case 'authorization/policies/':
        case 'authorization/policies':
          return req.reply({body:{RequireSuperAdminRole:['SuperAdmin'], RequireAtLeastAdminPanelViewerRole:['SuperAdmin']}});
        case 'shop/currency': return req.reply({body:{currency:'eur'}});
        case 'localization/version': return req.reply({body:{version:1}});
        case 'localization/'+language:
          return req.reply({body:{culture:language,version:1,entries:language==='de'
            ? {'Operations.RefundTitle':'Rückzahlungen'} : language==='fa'
              ? {'Operations.RefundTitle':'بازپرداخت‌ها','Operations.RefundBank':'واریز مبلغ توسط بانک ممکن است کمی بیشتر طول بکشد.'} : {}}});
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
    cy.visit(owner?'/orders/7001':'/admin/operations/refunds?order=7001',{onBeforeLoad(win) {
      win.localStorage.setItem('token',JSON.stringify('synthetic-only'));
      win.localStorage.setItem('ls-lang',JSON.stringify({code:language,dir:language==='fa'?'rtl':'ltr',source:'user'}));
    }});
    cy.contains('button','Decline').click();
  }


  function review(action:string) {
    cy.get('[data-cy='+action+']').click();
    cy.get('[data-cy=save]').should('be.disabled');
    cy.get('[data-cy=reason]').type('Proof XYZ');
    cy.get('[data-cy=save]').should('be.disabled');
    cy.get('[data-cy=verified]').check();
  }
  it('only replays an identical ambiguous submission and shows the queued status',()=>{
    visit('en','submit');
    review('Submit');
    cy.get('[data-cy=save]').click();
    cy.contains('button','Retry same request').click();
    cy.contains('Queued').should('exist');
    cy.get('[data-cy=Submit]').should('not.exist');
  });
  it('C6 recovers the identical command after a lost response and browser reload',()=>{
    visit('en','submit');
    review('Submit');
    cy.get('[data-cy=save]').click();
    cy.contains('button','Retry same request');
    cy.reload();
    review('Submit');
    cy.get('[data-cy=save]').click();
    cy.contains('Queued').should('exist');
  });
  it('invalidates action controls after a version conflict',()=>{
    visit('en','stale');
    review('Submit');
    cy.get('[data-cy=save]').click();
    cy.contains('[role=alert]','Refresh and review').should('exist');
    cy.get('[data-cy=Submit]').should('not.exist');
    cy.get('[data-cy=save]').should('not.exist');
  });
  it('requests a replacement without submitting it',()=>{
    visit('en','replace');
    review('Replace');
    cy.get('[data-cy=save]').click();
    cy.contains('Prepared for review').should('exist');
    cy.get('[data-cy=Submit]').should('not.exist');
  });
  it('requires an explicit external selection and renewed confirmation',()=>{
    visit('en','match');
    cy.contains('dd','test001').should('contain','Confirmed by Stripe');
    review('Match');
    cy.get('[data-cy=save]').should('be.disabled');
    cy.get('[data-cy=external]').select('local-proof');
    cy.get('[data-cy=verified]').should('not.be.checked').check();
    cy.get('[data-cy=save]').click();
    cy.contains('Request recorded').should('exist');
  });
  it('keeps German investigation available while submission is paused',()=>{
    visit('de','paused');
    cy.contains('h1','Rückzahlungen').should('exist');
    cy.contains('[role=alert]','negative_headroom').should('exist');
    cy.get('[data-cy=Submit]').should('not.exist');
    cy.get('[data-cy=Reconcile]').should('be.enabled');
  });
  it('shows Persian owner progress with a bank timing notice and no staff actions',()=>{
    cy.viewport(390,844);
    visit('fa','customer');
    cy.get('html').should('have.attr','dir','rtl');
    cy.get('app-order-refunds').should('contain','بازپرداخت‌ها').and('contain','واریز مبلغ توسط بانک');
    cy.get('app-order-refunds bdi').should('have.length',2);
    cy.get('[data-cy=Submit]').should('not.exist');
  });
});
