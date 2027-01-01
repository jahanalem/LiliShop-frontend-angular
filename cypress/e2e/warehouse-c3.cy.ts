// Static production app. Every API endpoint is intercepted and no real warehouse is used.
describe('C3 warehouse', {scrollBehavior:'center'}, () => {
  function visit(language:'en'|'de'|'fa', owner=false, paused=false) {
    const row = {id:'12345678-0000-4000-8000-012345678900',orderId:7001,kind:'Withdrawal',state:'Accepted',
      cursor:4,outstanding:2,inspection:0,pending:0,review:0,posted:0};
    const sent:unknown[] = [];
    let received = false;
    let approved = false;
    cy.intercept('**/api/**', req=>{
      const path = new URL(req.url).pathname.split('/api/')[1];
      if (owner && path.startsWith('operations/')) throw new Error('Private endpoint requested');
      if (req.method==='POST') {
        if (owner || paused) throw new Error('Unexpected warehouse write');
        if (path==='operations/warehouse/receipts') {
          expect(req.body).to.include({quantity:2,caseId:row.id,receiptKey:'parcel-1',expectedRevision:1});
          sent.push(req.body);
          received = true;
          if (sent.length===1) return req.reply({statusCode:503,body:{}});
          expect(req.body).to.deep.equal(sent[0]);
        } else if (path==='operations/warehouse/inspections') {
          expect(req.body).to.include({quantity:1,receiptId:'batch',outcome:'Sellable',expectedRevision:2});
          expect(req.body.delta).to.equal(undefined);
          approved = true;
        } else throw new Error('Unexpected API write');
        return req.reply({body:{id:'saved',revision:approved?3:2}});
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
            ? {'Operations.WWarehouse':'Warenrücknahme'} : language==='fa'
              ? {'Operations.RGoodsReceived':'تعداد کالای برگشتی دریافت‌شده'} : {}}});
        case 'orders/7001':
          return req.reply({body:{id:7001,hasAfterSaleAccount:true,status:'Paid',currency:'eur',subtotal:20,
            shippingPrice:4,total:24,orderDate:'2026-01-01',shipToAddress:{countryCode:'DE'},
            orderItems:[{productId:3,productName:'Book',quantity:2,price:10,lineGross:20,pictureUrl:'/favicon.ico'}]}});
        case 'orders/7001/after-sales': return req.reply({body:{canCancel:false,lines:[],cases:[]}});
        case 'orders/7001/returns':
          return req.reply({body:{balances:[],cases:[{...row,route:'Withdrawal',revision:2,reference:'Public receipt',
            history:[],evidence:[],notices:[],items:[{orderItemId:31,shipmentId:'parcel',requested:2,released:0,
              state:'Accepted',received:1,inspected:0}]}]}});
        case 'operations/warehouse':
          return req.reply({body:{enabled:!paused,postingEnabled:!paused,cases:[row]}});
        case 'operations/warehouse/exceptions': return req.reply({body:[]});
        case 'operations/warehouse/cases/'+row.id:
          return req.reply({body:{...row,revision:approved?3:received?2:1,history:[],
            lines:[{id:'item',name:'Book',sku:'TEST',orderItemId:31,shipmentId:'parcel',productId:3,variantId:5,
              available:received?0:2,state:'Accepted',held:2,received:received?2:0,posted:0,final:approved?1:0}],
            receipts:received?[{id:'batch',caseItemId:'item',allocated:2,exceptional:0,receiptKey:'parcel-1',
              receivedAt:'2026-01-02T10:00:00Z',unclassified:approved?1:2}]:[],
            decisions:approved?[{id:'work',caseItemId:'item',outcome:'Sellable',quantity:1,state:'Pending',
              decisionKey:'part-1',custodyAt:'2026-02-02T10:00:00Z'}]:[]}});
        default:return req.reply({body:[]});
      }
    });
    cy.visit(owner?'/orders/7001':'/admin/operations/warehouse',{onBeforeLoad(win) {
      win.localStorage.setItem('token',JSON.stringify('synthetic-only'));
      win.localStorage.setItem('ls-lang',JSON.stringify({code:language,dir:language==='fa'?'rtl':'ltr',source:'user'}));
    }});
    cy.contains('button','Decline').click();
  }
  function enter(receipt:boolean) {
    cy.get('[data-cy=key]').type(receipt?'parcel-1':'part-1');
    cy.get('[data-cy=quantity]').type(receipt?'2':'1');
    cy.get('[data-cy=time]').type('2026-02-02T12:30');
    cy.get('[data-cy=location]').type('A');
    if (receipt) cy.get('[data-cy=condition]').type('Sealed');
    else cy.get('[data-cy=outcome]').select('Sellable');
    cy.get('[data-cy=product]').type('3');
    cy.get('[data-cy=variant]').type('5');
    cy.get('[data-cy=proof]').type('Test');
    cy.get('[data-cy=reason]').type('Synthetic');
    cy.get('[data-cy=verified]').check();
    cy.get('[data-cy=save]').click();
  }
  it('replays a lost scan and queues one portion without showing a stock credit',()=>{
    visit('en');
    cy.get('[data-cy=warehouse-case]').click();
    cy.get('[data-cy=receive]').click();
    enter(true);
    cy.get('app-warehouse-form [role=alert]').should('exist');
    cy.get('[data-cy=save]').click();
    cy.get('[data-cy=inspect]').click();
    enter(false);
    cy.contains('Awaiting stock posting').should('exist');
    cy.contains('Inventory ledger entry').should('not.exist');
  });
  it('keeps German history readable while receiving is paused',()=>{
    visit('de',false,true);
    cy.contains('h1','Warenrücknahme').should('exist');
    cy.get('[data-cy=warehouse-case]').click();
    cy.contains('Book').should('exist');
    cy.get('[data-cy=receive]').should('not.exist');
  });
  it('shows only customer progress in the Persian order view',()=>{
    cy.viewport(390,844);
    visit('fa',true);
    cy.get('html').should('have.attr','dir','rtl');
    cy.get('[data-cy=physical-progress]').should('contain','تعداد کالای برگشتی دریافت‌شده').and('contain','1 / 2');
    cy.get('app-return-detail').should('contain','No refund is confirmed');
    cy.get('app-warehouse-form').should('not.exist');
  });
});
