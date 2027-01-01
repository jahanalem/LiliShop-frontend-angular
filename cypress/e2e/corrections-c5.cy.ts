// The static production app talks exclusively to these fixtures.
describe('C5 correction documents',{scrollBehavior:'center'},()=>{
  function visit(language:'en'|'de'|'fa', owner=false, stale=false) {
    let issued = language!=='en';
    const sent:unknown[]=[];
    const doc = {id:'doc',number:'COR-2026-C000001',originalNumber:'INV-7',issuedAt:'2026-10-24',effectiveDate:'2026-10-23',
      cashState:'Reserved',reason:'Price change',currency:'eur',grossMinor:-1999,netMinor:-1680,taxMinor:-319,rates:[{rateBps:1900,netMinor:-1680,taxMinor:-319}],pdfState:'Archived'};
    cy.intercept('**/api/**',req=>{
      const path = new URL(req.url).pathname.split('/api/')[1];
      if (owner && path.startsWith('operations/')) throw new Error('Private endpoint requested');
      if (req.method==='POST') {
        if (owner || path!=='operations/corrections/7001/decisions/adjustment') throw new Error('Unexpected write');
        expect(req.body).to.include({invoiceId:7,action:'Issue',expectedRevision:3,reason:'Approved'});
        expect(req.body.grossMinor).to.equal(undefined);
        if (stale) return req.reply({statusCode:409,body:{}});
        sent.push(req.body);
        if (sent.length===1) return req.reply({statusCode:503,body:{}});
        expect(req.body).to.deep.equal(sent[0]);
        issued=true;
        return req.reply({body:{eventId:3,action:'Issue'}});
      }
      if (req.method!=='GET') throw new Error('Unexpected method');
      switch(path) {
        case 'operations/corrections/7001':
          return req.reply({body:{invoiceId:7,number:'INV-7',enabled:true,issuance:true,notifications:true,rendering:true,
            decisions:[{remedy:'remedy',id:'adjustment',revision:3,documentState:issued?'Issued':'Ready',
              accountingState:'Determined',cashState:'Reserved',grossMinor:1999,rates:[],basis:'Approved'}],
            documents:issued?[{document:doc,mailState:'UnknownDelivery',revision:5,adjustmentId:'adjustment',
              attempts:1,items:[]}]:[], history:[]}});
        case 'orders/7001/corrections':return req.reply({body:[doc,{...doc,id:'other',number:'COR-2',pdfState:'Pending'}]});
        case 'orders/7001/corrections/doc/pdf':
          req.alias='protectedPdf';
          return req.reply({headers:{'content-type':'application/pdf'},body:'%PDF-synthetic'});
        case 'account/currentuser':
          return req.reply({body:{id:3, token: 'synthetic-only',displayName:'Test',email:'test@example.invalid',role:owner?'Member':'SuperAdmin'}});
        case 'authorization/policies/':
        case 'authorization/policies':
          return req.reply({body:{RequireSuperAdminRole:['SuperAdmin'], RequireAtLeastAdminPanelViewerRole:['SuperAdmin']}});
        case 'shop/currency': return req.reply({body:{currency:'eur'}});
        case 'localization/version': return req.reply({body:{version:1}});
        case 'localization/'+language:
          return req.reply({body:{culture:language,version:1,entries:language==='de'
            ? {'Operations.DTitle':'Rechnungskorrekturen'} : language==='fa'
              ? {'Operations.DTitle':'اصلاحیه‌های فاکتور','Operations.DHelp':'به معنی تأیید بازپرداخت نیست.'} : {}}});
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
    cy.visit(owner?'/orders/7001':'/admin/operations/corrections?order=7001',{onBeforeLoad(win) {
      win.localStorage.setItem('token',JSON.stringify('synthetic-only'));
      win.localStorage.setItem('ls-lang',JSON.stringify({code:language,dir:language==='fa'?'rtl':'ltr',source:'user'}));
    }});
    cy.contains('button','Decline').click();
  }

  function issue() {
    cy.get('[data-cy=Issue]').click();
    cy.get('[data-cy=reason]').type('Approved');
    cy.get('[data-cy=save]').should('be.disabled');
    cy.get('[data-cy=verified]').check();
    cy.get('[data-cy=save]').click();
  }
  it('retries the same issue command without changing cash status',()=>{
    visit('en');
    issue();
    cy.contains('button','Retry same request').click();
    cy.contains('h3','COR-2026-C000001').should('exist');
    cy.contains('Reserved').should('exist');
    cy.get('[data-cy=Issue]').should('not.exist');
  });
  it('drops stale issuance authority',()=>{
    visit('en',false,true);
    issue();
    cy.contains('[role=alert]','Refresh and review').should('exist');
    cy.get('[data-cy=save]').should('not.exist');
  });
  it('shows German review and never offers a simple retry after uncertain delivery',()=>{
    visit('de');
    cy.contains('h1','Rechnungskorrekturen').should('exist');
    cy.get('[data-cy=RetryMail]').should('not.exist');
    cy.get('[data-cy=ConfirmedAbsent]').click();
    cy.get('[data-cy=save]').should('be.disabled');
  });
  it('separates Persian customer documents, pending PDFs and cash status',()=>{
    cy.viewport(390,844);
    visit('fa',true);
    cy.get('html').should('have.attr','dir','rtl');
    cy.get('app-order-corrections').should('contain','اصلاحیه‌های فاکتور').and('contain','تأیید بازپرداخت نیست');
    cy.get('app-correction-card').should('have.length',2);
    cy.get('app-correction-card').first().should('contain','Price change');
    cy.get('app-correction-card button').should('have.length',1).click();
    cy.wait('@protectedPdf');
  });
});
