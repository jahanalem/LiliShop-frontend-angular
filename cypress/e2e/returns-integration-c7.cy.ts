// Requires the disposable SQL/HTTP fixture and its synthetic sessions. No stubbed successes.
describe('C7 return intake and review against isolated SQL', {scrollBehavior:'center'}, () => {
  function decline() {
    cy.get('#cookie-consent button.secondary').click();
  }

  function visitAs(role:'buyer'|'owner', target:(order:number)=>string) {
    cy.task('a6Session',role,{log:false}).then((data:any)=>{
      const order = data.fixture.dispatched;
      expect(order).to.be.a('number').and.be.greaterThan(0);
      cy.visit(target(order),{onBeforeLoad(win) {
        win.localStorage.setItem('token',JSON.stringify(data.token));
        win.localStorage.setItem('ls-lang',JSON.stringify({code:'en',dir:'ltr',source:'user'}));
      }});
      decline();
    });
  }

  it('recovers a committed partial defect, reviews it as staff and shows only customer instructions after reload',()=>{
    const statement='Synthetic defect C7 <b>one parcel</b>';
    const instructions='C7 synthetic customer instructions';
    const reason='Internal test review C7';
    let firstRequest:unknown;
    let reference:string;
    let caseId:string;
    let writes=0;
    cy.intercept('GET','**/api/orders/*/returns').as('buyerCases');
    cy.intercept('POST','**/api/orders/*/returns',req=>{
      writes++;
      expect(req.body).to.include({kind:'Defect',full:false,statement,confirmed:true});
      expect(req.body.items).to.have.length(1);
      expect(req.body.items[0].quantity).to.equal(1);
      if (writes===1) {
        firstRequest=req.body;
        // Lose only the first response, after SQL has actually committed.
        req.continue(res=>{
          expect(res.statusCode).to.equal(201);
          reference=res.body.reference;
          expect(reference).to.match(/^[a-f0-9-]{36}$/i);
          res.send({statusCode:503,body:{code:'simulated_lost_response'}});
        });
      } else {
        expect(req.body).to.deep.equal(firstRequest);
        req.continue();
      }
    }).as('defect');
    visitAs('buyer',order=>'/orders/'+order);
    cy.wait('@buyerCases').then(({response})=>{
      const {balances,cases}=response!.body;
      expect(cases).to.have.length(0);
      expect(balances).to.have.length(2);
      expect(balances[0].shipmentId).not.to.equal(balances[1].shipmentId);
      expect(balances.map((line:any)=>line.available)).to.deep.equal([1,1]);
    });
    cy.get('[data-cy=kind]').select('Defect');
    cy.get('[data-cy=email]').type('fixture@example.invalid');
    cy.get('[data-cy=full]').uncheck();
    cy.get('app-declaration input[type=number]').should('have.length',2).first().type('1');
    cy.get('[data-cy=statement]').type(statement);
    cy.press(Cypress.Keyboard.Keys.TAB);
    cy.focused().should('have.attr','data-cy','review');
    cy.focused().type('{enter}');
    cy.get('app-declaration dd').should('contain.text',statement);
    cy.get('app-declaration dd b').should('not.exist');
    cy.get('[data-cy=confirm]').click();
    cy.wait('@defect').its('response.statusCode').should('eq',503);
    cy.get('app-declaration [role=alert]').should('be.visible');
    cy.window().then(win=>{
      const slots=Object.keys(win.sessionStorage).filter(k=>k.startsWith('ls-intake-'));
      expect(slots).to.have.length(1);
      const retry=JSON.parse(win.sessionStorage.getItem(slots[0])!);
      expect(retry).to.have.keys('id','time');
      expect(retry.id).to.equal((firstRequest as {commandId:string}).commandId);
    });
    cy.get('[data-cy=confirm]').click();
    cy.wait('@defect').then(({response})=>{
      expect(response!.statusCode).to.equal(201);
      expect(response!.body.reference).to.equal(reference);
    });
    cy.get('[data-cy=receipt]').should('contain.text','No refund is confirmed');
    cy.wait('@buyerCases').then(({response})=>{
      const {balances,cases}=response!.body;
      expect(cases).to.have.length(1);
      expect(cases[0]).to.include({reference,state:'Escalated',kind:'Defect'});
      expect(cases[0].items).to.have.length(1);
      expect(cases[0].items[0]).to.include({requested:1,received:0,released:0});
      expect(balances.map((line:any)=>line.available).sort()).to.deep.equal([0,1]);
      caseId=cases[0].id;
      expect(writes).to.equal(2);
    });
    cy.window().then(win=>expect(Object.keys(win.sessionStorage).filter(k=>k.startsWith('ls-intake-'))).to.be.empty);

    cy.intercept('POST','**/api/operations/returns/*/decision').as('decision');
    visitAs('owner',order=>'/admin/operations/returns?order='+order+'&case='+caseId);
    cy.get('app-return-detail').should('contain.text','Further review needed').and('contain.text',statement);
    cy.get('[data-cy=action]').select('Instructions');
    cy.get('[data-cy=action]').closest('section').within(()=>{
      cy.get('textarea[maxlength=2000]').type(instructions);
      cy.get('input[maxlength=300]').type(reason);
      cy.contains('button','Save').click();
    });
    cy.wait('@decision').then(({request,response})=>{
      expect(request.url).to.include('/returns/'+caseId+'/decision');
      expect(request.body).to.include({action:'Instructions',instructions,reason});
      expect(request.body.expectedRevision).to.be.greaterThan(0);
      expect(response!.statusCode).to.equal(200);
      cy.window({log:false}).then(async win=>{
        const frame=win.document.createElement('iframe');
        win.document.body.appendChild(frame);
        const peer=frame.contentWindow!;
        const post=(body:unknown)=>peer.fetch(request.url,{method:'POST',
          headers:{Authorization:'Bearer '+JSON.parse(peer.localStorage.getItem('token')!),'Content-Type':'application/json'},
          body:JSON.stringify(body)});
        const same=await post(request.body);
        expect(same.status).to.equal(200);
        expect(await same.json()).to.deep.equal(response!.body);
        const conflict=await post({...request.body,instructions:'Changed without new key'});
        expect(conflict.status).to.equal(409);
        const stale=await post({...request.body,commandId:crypto.randomUUID(),instructions:'Stale second editor'});
        expect(stale.status).to.equal(409);
      });
    });
    cy.get('app-return-detail').should('contain.text',instructions).and('contain.text',reason);
    visitAs('buyer',order=>'/orders/'+order);
    cy.wait('@buyerCases').then(({response})=>{
      const cases=response!.body.cases;
      expect(cases).to.have.length(1);
      expect(cases[0]).to.include({reference,instructions,id:caseId});
      expect(JSON.stringify(cases)).not.to.include(reason);
      expect(JSON.stringify(cases)).not.to.include('Synthetic defect C7');
    });
    cy.reload();
    decline();
    cy.get('app-return-detail').should('contain.text',instructions).and('not.contain.text',reason)
      .and('contain.text','No refund is confirmed');
    cy.get('[data-cy=physical-progress]').should('contain.text','0 / 1');
    cy.get('[data-cy=action]').should('not.exist');
  });

  for (const [code,dir,title,review] of [
    ['de','ltr','Vertrag widerrufen','Angaben prüfen'],
    ['fa','rtl','انصراف از قرارداد','بازبینی اطلاعات']
  ]) {
    it('keeps the public withdrawal form accessible and localized across reload in '+code,()=>{
      cy.viewport(390,844);
      cy.intercept('GET','**/api/withdrawals/content/'+code).as('content');
      cy.visit('/withdrawal',{onBeforeLoad(win) {
        win.localStorage.setItem('ls-lang',JSON.stringify({code,dir,source:'user'}));
      }});
      for (let step=0;step<2;step++) {
        if (step) cy.reload();
        decline();
        cy.wait('@content').its('response.body.enabled').should('eq',true);
        cy.get('html').should('have.attr','dir',dir);
        cy.get('app-declaration h2').should('contain.text',title);
        cy.get('[data-cy=review]').should('contain.text',review).focus();
        cy.focused().should('have.attr','data-cy','review');
        cy.get('app-declaration').then(el=>expect(el[0].scrollWidth).to.be.at.most(391));
      }
    });
  }
});
