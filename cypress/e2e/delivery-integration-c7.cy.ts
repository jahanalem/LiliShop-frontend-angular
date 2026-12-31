// The C7 host supplies a paid split order, synthetic accounts, a fixed clock and real local SQL.
describe('D3a parcel delivery in Purchase Operations', { scrollBehavior: 'center' }, () => {
  function visit(role:'owner'|'buyer', code='en') {
    cy.task('a6Session', role, { log:false }).then((data:any) => {
      cy.visit((role === 'owner' ? '/admin/operations/orders/' : '/orders/') + data.fixture.dispatched, {
        onBeforeLoad(win) {
          win.localStorage.setItem('token',JSON.stringify(data.token));
          win.localStorage.setItem('ls-lang',JSON.stringify({code, dir:code==='fa'?'rtl':'ltr',source:'user'}));
        },
      });
    });
    cy.get('#cookie-consent button.secondary').click();
  }

  it('records and corrects one parcel, recovers a lost response and shows a dispute to the buyer', () => {
    let local:string;
    let original:any;
    let initialPlan:object;
    let revision:number;
    let writes = 0;
    const panel = 'app-parcel-delivery';
    const note = 'private proof D3a';
    cy.intercept('GET','**/api/operations/orders/*/shipments').as('plan');
    cy.intercept('POST','**/api/operations/orders/*/shipments/*/delivery-evidence', req => {
      writes++;
      if (writes===5) {
        expect(req.body.supersedesId).to.equal(null);
        expect(req.body.commandId).not.to.equal(original.commandId);
        req.continue(res => { expect(res.statusCode).to.equal(409); });
      } else if (writes===1) {
        original = req.body;
        expect(original.supersedesId).to.equal(null);
        req.continue(res => {
          expect(res.statusCode).to.equal(200);
          revision = res.body.id;
          res.send({ statusCode:503, body:{code:'simulated_lost_response'} });
        });
      } else {
        if(writes===2) expect(req.body).to.deep.equal(original);
        else expect(req.body.supersedesId).to.equal(revision);
        req.continue(res => {
          expect(res.statusCode).to.equal(200);
          if(writes>2) expect(res.body.id).to.be.greaterThan(revision);
          revision = res.body.id;
        });
      }
    }).as('entry');
    visit('owner');
    cy.wait('@plan').then(({response})=>{
      initialPlan = response!.body;
      const instant = new Date(response!.body.history.find((h:any)=>h.action==='Dispatched').createdAt);
      local = new Date(instant.getTime()-instant.getTimezoneOffset()*60000).toISOString().slice(0,19);
    });
    cy.get(panel).should('have.length',2);
    function save(source?:string) {
      cy.get(panel).first().within(()=>{
        cy.get('.delivery-entry summary').click();
        if (source) {
          cy.get('select[name=source]').select(source);
          cy.get('input[name=occurred]').then(field=>{
            const input = field[0] as HTMLInputElement;
            input.value = local;
            input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input',{bubbles:true}));
          });
        } else cy.get('select[name=decision]').select('Disputed');
        cy.get('input[name=reason]').type(note);
        cy.get('button[type=submit]').click();
      });
    }
    save('RecipientRecord');
    cy.wait('@entry').its('response.statusCode').should('eq',503);
    cy.contains('app-order-parcels button','Retry same request').click();
    cy.wait('@entry');
    cy.wait('@plan');
    cy.get(panel+' .delivery-status').first().should('contain.text','Delivery verified');
    cy.get(panel+' .delivery-status').last().should('contain.text','Delivery unconfirmed');
    save('CarrierProof');
    cy.wait('@entry');
    cy.wait('@plan');
    cy.get(panel).first().find('li').should('have.length',2);
    save();
    cy.wait('@entry');
    cy.wait('@plan');
    cy.get(panel).first().find('li').should('have.length',3);
    cy.get(panel).first().should('contain.text',note);
    // Another editor still has the first real plan. Only the read is stale.
    // SQL must reject the new command and the editor must refresh its evidence.
    cy.intercept({method:'GET', url:'**/api/operations/orders/*/shipments', times:1},
      req => { req.reply({body:initialPlan}); }).as('stalePlan');
    cy.reload();
    cy.get('#cookie-consent button.secondary').click();
    cy.wait('@stalePlan');
    save('RecipientRecord');
    cy.wait('@entry').its('response.statusCode').should('eq',409);
    cy.get('app-order-parcels').should('contain.text','Evidence or order changed');
    cy.get(panel).first().find('li').should('have.length',3);
    visit('buyer','de');
    cy.get('.parcel-delivery').should('contain.text','Zustellung strittig').and('contain.text','Zustellung unbestätigt');
    cy.viewport(390,844);
    visit('buyer','fa');
    cy.get('html').should('have.attr','dir','rtl');
    cy.get('.parcel-delivery').should('have.length',2).and('contain.text','تحویل مورد اعتراض است')
      .and('contain.text','تحویل تأیید نشده است');
    cy.get('body').should('not.contain.text',note);
    cy.get(panel).should('not.exist');
  });
});
