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
  function openPayment(card:string){
    cy.window({timeout:30000}).its('Stripe').should('be.a','function');
    reviewDelivery(false);
    enterTestCard(card);
  }
  it('resumes the retained unpaid browser-abandoned attempt and verifies its original payment',()=>{
    let checkout='',intent='';
    const checkStarts=watchStarts(0);
    cy.intercept('POST','**/api/checkout/*/resume',req=>{
      expect(checkout).to.be.a('string').and.not.empty;
      expect(new URL(req.url).pathname).eq('/api/checkout/'+checkout+'/resume');
      req.continue();
    }).as('resume');
    cy.task('a6AbandonedSession',null,{log:false}).then((data:any)=>{
      checkout=data.checkout;intent=data.intent;
      expect(data.input.basketId).eq(data.basketId);
      expect(data.input.shippingQuote.requestKey).eq(data.requestKey);
      expect(data.input.shippingQuote.id).to.be.a('string').and.not.empty;
      expect(data.input.shipToAddress.countryCode).eq('DE');
      cy.visit('/basket',{onBeforeLoad(win){
        win.localStorage.clear();win.sessionStorage.clear();
        win.localStorage.setItem('token',JSON.stringify(data.token));win.localStorage.setItem('basket_id',JSON.stringify(data.basketId));
        win.localStorage.setItem('ls-lang',JSON.stringify({code:'en',dir:'ltr',source:'user'}));
        const consent=JSON.stringify({value:true,expires:Date.now()+3600000});win.localStorage.setItem('cookie_consent',consent);win.localStorage.setItem('stripe_consent',consent);
        win.localStorage.setItem(data.storageKey,JSON.stringify({requestKey:data.requestKey,checkoutId:data.checkout,fingerprint:JSON.stringify(data.input)}));
      }});
    });
    openPayment('4000000000003220');cy.contains('button',/Submit order/i).click();
    cy.wait('@resume').then(({response})=>{expect(response!.statusCode).eq(200);expect(response!.body.id).eq(checkout);});
    cy.document({timeout:30000}).should(doc=>{
      expect(allDocuments(doc).slice(1).flatMap(d=>Array.from(d.querySelectorAll('button'))).find(b=>/complete|authorize/i.test(b.textContent||''))).to.exist;
    }).then(doc=>{
      const button=allDocuments(doc).slice(1).flatMap(d=>Array.from(d.querySelectorAll('button'))).find(b=>/complete|authorize/i.test(b.textContent||''))!;cy.wrap(button,{log:false}).click();
    });
    cy.location('pathname',{timeout:120000}).should('eq','/checkout/success');
    cy.then(()=>cy.task('a6Effects',{checkout,label:'abandon-resumed-fulfilled'},{log:false})).then((s:any)=>{
      expect(s.State).eq('PaymentVerified');expect(s.PaymentIntentId).eq(intent);expect(s.attempts).eq(1);
      expect(s.handoffs).eq(1);expect(s.invoices).eq(1);expect(s.mailIntents).eq(1);expect(s.lineEffects).eq(1);
    });
    cy.then(checkStarts);
  });
});
