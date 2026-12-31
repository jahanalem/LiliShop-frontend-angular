describe('C7 buyer cancellation with real API and SQL', {scrollBehavior:'center'}, () => {
  it('keeps the paid remedy open across reload after a partial cancellation', () => {
    cy.task('a6Session','buyer',{log:false}).then((data:any) => {
      cy.intercept('POST','**/api/orders/'+data.fixture.stop+'/cases').as('cancel');
      cy.visit('/orders/'+data.fixture.stop,{onBeforeLoad(win) {
        win.localStorage.setItem('token',JSON.stringify(data.token));
        win.localStorage.setItem('ls-lang',JSON.stringify({code:'en',dir:'ltr',source:'user'}));
      }});
    });
    cy.contains('button','Decline').click();
    cy.get('app-after-sale-order').within(() => {
      cy.contains('mat-label','Quantity to cancel').click();
      cy.get('input[type=number]').type('1');
      cy.contains('mat-label','Reason for cancellation').click();
      cy.get('input[required]').type('Synthetic change of plans');
      cy.get('input[type=checkbox]').check();
      cy.contains('button','Request cancellation').click();
    });
    cy.wait('@cancel').its('response.statusCode').should('be.oneOf',[200,201]);
    cy.get('app-after-sale-order').should('contain.text','Cancelled 1');
    cy.reload();
    cy.get('app-after-sale-order').should('contain.text','Cancelled 1').and('contain.text','No refund issued');
  });
  it('rejects stale cancellation from another browsing context and clears the previous buyer on account switch',()=>{
    let order:number;
    cy.task('a6Session','buyer',{log:false}).then((data:any)=>{
      order=data.fixture.stop;
      cy.visit('/orders/'+order,{onBeforeLoad(win) {
        win.localStorage.setItem('token',JSON.stringify(data.token));
        win.localStorage.setItem('ls-lang',JSON.stringify({code:'en',dir:'ltr',source:'user'}));
      }});
    });
    cy.get('app-after-sale-order input[type=number]').should('exist');
    cy.task('a6Session','other',{log:false}).then((second:any)=>{
      cy.window({log:false}).then(async win=>{
        // Two same-origin documents share storage like tabs, with independent request contexts.
        const frame=win.document.createElement('iframe');
        win.document.body.appendChild(frame);
        const peer=frame.contentWindow!;
        const root=win.location.origin+'/api/orders/'+order;
        const token=JSON.parse(win.localStorage.getItem('token')!);
        const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
        const read=async()=> (await win.fetch(root+'/after-sales',{headers})).json();
        const before=await read();
        const post=(w:Window,id:string)=>w.fetch(root+'/cases',{method:'POST',headers,body:JSON.stringify({
          commandId:id,reason:'C7 competing cancellation',expectedOrderRevision:before.orderRevision,
          items:[{orderItemId:before.lines[0].orderItemId,quantity:1}]
        })});
        const replies=await Promise.all([post(win,crypto.randomUUID()),post(peer,crypto.randomUUID())]);
        expect(replies.map(r=>r.status).sort()).to.deep.equal([200,409]);
        const after=await read();
        expect(after.cases.length).to.equal(before.cases.length+1);
        expect(after.lines[0].cancelled).to.equal(before.lines[0].cancelled+1);
        peer.localStorage.setItem('token',JSON.stringify(second.token));
      });
    });
    cy.get('app-after-sale-order').should('not.exist');
  });

  for (const linked of [false,true]) {
    it('records an explicit '+(linked?'linked':'anonymous unmatched')+' withdrawal and returns a private reference',()=>{
      const route=linked?'**/api/orders/*/returns':'**/api/withdrawals';
      cy.intercept('POST',route).as('withdraw');
      cy.task('a6Session','buyer',{log:false}).then((data:any)=>{
        cy.visit(linked?'/orders/'+data.fixture.order:'/withdrawal',{onBeforeLoad(win) {
          if(linked) win.localStorage.setItem('token',JSON.stringify(data.token));
          win.localStorage.setItem('ls-lang',JSON.stringify({code:'en',dir:'ltr',source:'user'}));
        }});
      });
      cy.contains('button','Decline').click();
      cy.get('[data-cy=email]').type('c7@example.invalid');
      cy.get('[data-cy=statement]').type('C7 synthetic declaration');
      cy.get('[data-cy=review]').click();
      cy.get('app-declaration dd').should('contain.text','C7 synthetic declaration');
      cy.get('[data-cy=confirm]').click();
      cy.wait('@withdraw').then(({response,request})=>{
        expect(request.body).to.include({kind:'Withdrawal',full:true,confirmed:true});
        expect(response!.statusCode).to.equal(201);
        expect(response!.body.reference).to.match(/^[a-f0-9-]{36}$/i);
        if (!linked) {
          expect(request.headers).not.to.have.property('authorization');
          expect(response!.body).not.to.have.property('orderId');
          expect(response!.body).not.to.have.property('email');
        }
      });
      cy.get('[data-cy=receipt]').should('contain.text','No refund is confirmed');
    });
  }
});
