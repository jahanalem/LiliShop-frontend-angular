// Opt-in actual sandbox coverage. Run only with the guarded follow-up runner/config.
// Payment confirmation, Stripe.js/Elements, HTTP authorization and webhooks are real.
import { enterTestCard, reviewDelivery, watchStarts } from './quoted-checkout';

describe('A6 follow-up abandoned authentication recovery',()=>{
  function allDocuments(doc: Document): Document[] {
    const docs=[doc];
    for(const frame of Array.from(doc.querySelectorAll('iframe'))){
      try {if(frame.contentDocument) docs.push(...allDocuments(frame.contentDocument));}catch{}
    }
    return docs;
  }
  function openPayment(card:string, fresh=true){
    if(fresh){
    cy.task('a6Session','owner',{log:false}).then((session:any)=>{
      cy.task('a6Basket',null,{log:false}).then((data:any)=>{
        cy.visit('/basket',{onBeforeLoad(win){
          win.localStorage.clear();win.sessionStorage.clear();
          win.localStorage.setItem('token',JSON.stringify(session.token));
          win.localStorage.setItem('basket_id',JSON.stringify(data.basketId));
          win.localStorage.setItem('ls-lang',JSON.stringify({code:'en',dir:'ltr',source:'user'}));
          const consent=JSON.stringify({value:true,expires:Date.now()+3600000});
          win.localStorage.setItem('cookie_consent',consent);win.localStorage.setItem('stripe_consent',consent);
        }});
      });
    });
    } else cy.visit('/basket');
    cy.window({timeout:30000}).its('Stripe').should('be.a','function');
    reviewDelivery(fresh);
    enterTestCard(card);
  }
  it('abandons a real challenge then completes the same saved attempt without a replacement',()=>{
    let checkout='',intent='';
    const checkStarts=watchStarts(1);
    cy.intercept('POST','**/api/checkout/*/resume',req=>{
      expect(checkout).to.be.a('string').and.not.empty;
      expect(new URL(req.url).pathname).eq('/api/checkout/'+checkout+'/resume');
      req.continue();
    }).as('resume');
    openPayment('4000000000003220');cy.contains('button',/Submit order/i).click();
    cy.wait('@prepare').then(({response})=>{expect(response!.statusCode).eq(200);checkout=response!.body.id;});
    cy.document({timeout:30000}).should(doc=>{
      expect(allDocuments(doc).slice(1).flatMap(d=>Array.from(d.querySelectorAll('button'))).find(b=>/complete|authorize/i.test(b.textContent||''))).to.exist;
    });
    cy.then(()=>cy.task('a6Provider',{checkout,label:'abandon-before'},{log:false})).then((p:any)=>{
      expect(p.status).eq('requires_action');expect(p.amount_received).eq(0);intent=p.id;
    });
    // Navigate away from the active challenge, destroying its browser context, then reopen status.
    cy.then(()=>cy.visit(`/checkout/success?checkout=${checkout}`));
    cy.get('app-checkout-success').should('not.contain.text','Payment received');
    cy.reload();cy.get('app-checkout-success').should('not.contain.text','Payment received');
    cy.then(()=>cy.task('a6Snapshot',{checkout,label:'abandon-local-unpaid'},{log:false})).then((s:any)=>{
      expect(s.handoffs).eq(0);expect(s.invoices).eq(0);expect(s.lineEffects).eq(0);expect(s.attempts).eq(1);
    });
    cy.then(()=>cy.task('a6Provider',{checkout,label:'abandon-after-navigation'},{log:false})).then((p:any)=>{
      expect(p.amount_received).eq(0);expect(p.id).eq(intent);
    });
    cy.then(checkStarts);
    openPayment('4000000000003220',false);cy.contains('button',/Submit order/i).click();
    cy.wait('@resume').then(({response})=>{expect(response!.statusCode).eq(200);expect(response!.body.id).eq(checkout);});
    cy.document({timeout:30000}).should(doc=>{
      expect(allDocuments(doc).slice(1).flatMap(d=>Array.from(d.querySelectorAll('button'))).find(b=>/complete|authorize/i.test(b.textContent||''))).to.exist;
    }).then(doc=>{
      const button=allDocuments(doc).slice(1).flatMap(d=>Array.from(d.querySelectorAll('button'))).find(b=>/complete|authorize/i.test(b.textContent||''))!;
      cy.wrap(button,{log:false}).click();
    });
    cy.location('pathname',{timeout:120000}).should('eq','/checkout/success');
    cy.then(()=>cy.task('a6Effects',{checkout,label:'abandon-resumed-fulfilled'},{log:false})).then((s:any)=>{
      expect(s.State).eq('PaymentVerified');expect(s.PaymentIntentId).eq(intent);expect(s.attempts).eq(1);
      expect(s.handoffs).eq(1);expect(s.invoices).eq(1);expect(s.mailIntents).eq(1);expect(s.lineEffects).eq(1);
    });
    cy.then(checkStarts);
  });
});
