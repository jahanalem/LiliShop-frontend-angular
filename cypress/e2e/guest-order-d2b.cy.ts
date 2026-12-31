// Deterministic UI checks only. integration-d2b.cjs separately exercises real HTTPS grants.
describe('D2b guest access and pending purchase recovery', {scrollBehavior:'center'}, () => {
  const role='app-guest-order';
  const open='[data-cy=guest-mode]';
  const session={scope:'Recovery',canRead:true,canAct:true,canLink:true,canRecover:true,
    expiresInSeconds:300,csrf:'synthetic'};
  const view={id:'checkout',attemptId:'fixed',shippingQuoteId:'offer',currency:'eur',totalMinor:1000,subtotal:8,
    shipping:2,total:10,state:'Ready',financialHash:'A'.repeat(64),financial:{treatment:'Taxable',
      productDiscountMinor:0,orderDiscountMinor:0,netMinor:840,taxMinor:160,grossMinor:1000,
      rates:[{rateBps:1900,netMinor:840,taxMinor:160,grossMinor:1000}]}};
  const translations={
    en:'Guest order', de:'Gastbestellung', fa:'سفارش مهمان', ar:'طلب الضيف'
  };
  const invalid={
    en:'We could not verify this request. Check the details or request a new code.',
    de:'Die Anfrage konnte nicht bestätigt werden. Prüfen Sie die Angaben oder fordern Sie einen neuen Code an.',
    fa:'امکان تأیید این درخواست نبود. اطلاعات را بررسی کنید یا کد جدید بگیرید.',
    ar:'تعذّر التحقق من الطلب. راجع البيانات أو اطلب رمزاً جديداً.'
  };

  function arrange(mode:'disabled'|'challenge'|'recovery',lang:keyof typeof translations='en') {
    expect(Cypress.config('baseUrl')).to.match(/^https:\/\/localhost:\d+$/);
    const calls={session:0,verify:0,confirm:0};
    cy.intercept('**/api/**',req=>{
      const url=new URL(req.url);
      const path=url.pathname.slice(5);
      if (!path.startsWith('guest/orders/')) {
        expect(path.startsWith('account/')).to.equal(false);
        expect(req.method).to.equal('GET');
        if (path==='localization/version') return req.reply({body:{version:1}});
        if (path==='localization/'+lang) return req.reply({body:{culture:lang,version:1,entries:{
          'GuestOrder.Order':translations[lang], 'GuestOrder.Invalid':invalid[lang],
          'GuestOrder.Unavailable':'Access unavailable', 'GuestOrder.Pending':'Please wait for payment verification',
          'GuestOrder.PaymentVerified':'Payment verified', 'GuestOrder.Expired':'Access ended'
        }}});
        if (path==='shop/currency') return req.reply({body:{currency:'eur'}});
        return req.reply({body:[]});
      }
      expect(url.search).to.equal('');
      expect(req.headers.authorization).to.be.undefined;
      expect(req.headers['x-guest-mode']).to.equal('order');
      expect(req.headers['x-guest-request']).to.equal('1');
      if (path==='guest/orders/session' && req.method==='GET') {
        calls.session++;
        if (mode==='disabled') return req.reply({body:{scope:'None',canRead:false,canRecover:false}});
        return req.reply({body:{...session,scope:mode==='challenge'?'Challenge':'Recovery'}});
      }
      expect(req.headers['x-guest-csrf']).to.equal(session.csrf);
      if (path==='guest/orders/verify' && mode==='challenge') {
        calls.verify++;
        return req.reply({statusCode:422,body:{code:'guest_code_invalid',detail:'Do not display this text'}});
      }
      if (mode==='recovery') {
        const expiresAt=new Date(Date.now()+300000).toISOString();
        if (path==='guest/orders/recovery' && req.method==='GET') {
          return req.reply({body:{...view,expiresAt,state:calls.confirm?'PaymentVerified':'Ready'}});
        }
        if (path==='guest/orders/recovery/confirmation' && req.method==='POST') {
          expect(++calls.confirm).to.equal(1);
          expect(req.body).to.deep.equal({attemptId:'fixed',shippingQuoteId:'offer',currency:'eur',
            totalMinor:1000,financialHash:view.financialHash});
          return req.reply({body:{...view,state:'Verifying',expiresAt}});
        }
      }
      throw new Error('Unapproved access request');
    });
    cy.visit('/guest-order',{onBeforeLoad(win) {
      win.localStorage.setItem('ls-lang',JSON.stringify({code:lang,dir:['ar','fa'].includes(lang)?'rtl':'ltr',source:'user'}));
    }});
    cy.contains('button','Decline').click();
    cy.get(role+' h1').should('contain',translations[lang]);
    cy.then(()=>expect(calls.session).to.equal(0));
    cy.get(open).click();
    return calls;
  }

  it('disables admission without removing the public withdrawal path',()=>{
    arrange('disabled');
    cy.get(role+' [role=alert]').should('contain','Access unavailable');
    cy.get(role+' input').should('not.exist');
    cy.get(role+' a[href="/withdrawal"]').should('be.visible');
  });

  for (const language of ['de','fa','ar'] as const) {
    it('clears invalid verification material and keeps neutral errors in '+language,()=>{
      cy.viewport(390,844);
      const calls=arrange('challenge',language);
      cy.get('html').should('have.attr','dir',language==='de'?'ltr':'rtl');
      cy.get('[data-cy=access-proof]').type('12345678',{log:false});
      cy.get('[data-cy=verify]').click();
      cy.get(role+' [role=alert]').should('contain',invalid[language]);
      cy.get('[data-cy=access-proof]').should('have.value','');
      cy.get('body').should('not.contain','Do not display this text');
      cy.location('search').should('equal','');
      cy.then(()=>expect(calls.verify).to.equal(1));
    });
  }

  it('requires consent, continues one initial attempt and only reports a server verification',()=>{
    const calls=arrange('recovery');
    const retry=role+' fieldset button[mat-flat-button]';
    cy.get(retry).should('be.disabled');
    cy.then(()=>expect(calls.confirm).to.equal(0));
    cy.get(role+' input[type=checkbox]').check();
    cy.get(retry).click();
    cy.get(role+' fieldset [role=status]').should('contain','Please wait for payment verification');
    cy.get(role+' fieldset [role=status]').should('contain','Payment verified');
    cy.get('app-guest-order-detail').should('not.exist');
    cy.then(()=>expect(calls.confirm).to.equal(1));
    cy.get('#stripe-js').should('not.exist');
  });
});
