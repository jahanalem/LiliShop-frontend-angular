// Run through relations-d4.cjs with the isolated HTTPS fixture. Product metadata
// is synthetic. Only the explicitly labelled unresolved case stubs review decisions.
describe('D4 product relationships', {scrollBehavior:'center'}, () => {
  const panel = 'app-product-relations-editor';
  const shelves = 'app-related-products';
  it('curates both shelves, reads their live prices and navigates in RTL', () => {
    cy.task('a6Session','owner',{log:false}).then((data:any) => {
      const id = data.fixture.product;
      const [first,second,third] = data.fixture.targets;
      for (const n of [id,first,second,third]) {
        cy.intercept('GET','**/api/products/'+n,{body:{id:n,name:'Fixture '+n,price:999,description:'Synthetic',
          productPhotos:[],productTypeId:1,productBrandId:1,isActive:true,hasVariants:false}});
      }
      cy.intercept('GET','**/api/products/brands*',{body:[]});
      cy.intercept('GET','**/api/products/types*',{body:[]});
      cy.intercept('GET','**/api/products/*/translations',{body:[]});
      cy.intercept('GET','**/api/products/*/photo-attribute-values',{body:[]});
      cy.intercept('GET','**/api/products/*/relations').as('readLinks');
      cy.intercept('GET','**/api/productvariants/product/*',{body:[]});
      cy.intercept('GET','**/api/discounts/product/*',{statusCode:204});
      cy.intercept('GET','**/api/NotificationSubscription/check*',{body:false});
      cy.intercept('GET','**/api/productattributes/**',{body:[]});
      cy.intercept('PUT','**/api/products/*/relations').as('saveLinks');
      const visit = (path:string,code:string) => {
        cy.visit(path,{onBeforeLoad(win) {
          win.localStorage.setItem('token',JSON.stringify(data.token));
          win.localStorage.setItem('ls-lang',JSON.stringify({code,dir:code==='en'?'ltr':'rtl',source:'user'}));
          win.localStorage.setItem('ls-theme',JSON.stringify('light'));
        }});
        cy.get('#cookie-consent button.secondary').click();
      };
      visit('/admin/products/edit/'+id,'en');
      cy.get('app-edit-product',{timeout:15000}).should('exist');
      cy.wait('@readLinks').its('response.statusCode').should('eq',200);
      cy.get(panel+' input[type=search]').type('D4-'+id+'-{enter}');
      cy.get(panel+' ul li').should('have.length',3);
      cy.get(panel+' ul button').first().click().should('be.disabled');
      cy.get(panel+' ul button').eq(1).click();
      cy.get(panel+' ol li').eq(1).contains('Move up').click();
      cy.get(panel+' ol li').first().should('contain.text','#'+second);
      cy.get(panel+' form select').select('Complementary');
      cy.get(panel+' ul button').last().click();
      cy.get(panel+' ol li').eq(1).contains('Remove').click();
      cy.contains(panel+' button','Save relationships').click();
      cy.wait('@saveLinks').its('response.statusCode').should('eq',200);
      cy.get(panel).should('contain.text','Relationships saved');
      cy.get(panel+' [role=status]').should('have.focus');
      cy.viewport(390,844);
      for (const [code,title] of [['fa','محصولات مشابه'],['ar','منتجات مشابهة']]) {
        visit('/shop/'+id,code);
        cy.get('html').should('have.attr','dir','rtl');
        cy.get(shelves+' section').should('have.length',2);
        cy.get(shelves+' section').each(section=>{
          const heading = section[0].querySelector('h2');
          expect(heading?.id).to.equal(section[0].getAttribute('aria-labelledby'));
          expect(heading?.textContent?.trim()).not.to.equal('');
        });
        cy.get(shelves+' h2').first().should('have.text',title);
        cy.get(shelves+' a').first().should('contain.text','D4-'+id+'-1').and('have.attr','href','/shop/'+second);
        cy.get(shelves+' a').last().should('have.attr','href','/shop/'+third);
        cy.get(shelves+' strong').first().invoke('text').should('match',/31|۳۱|٣١/);
        cy.get(shelves+' ul').first().then(el=>expect(el[0].scrollWidth).to.be.at.most(el[0].clientWidth+1));
        cy.get('html').should('have.css','color-scheme','light');
        const theme = 'button.ls-header__action';
        cy.get(theme).should('be.visible').and('have.attr','aria-label').and('not.be.empty');
        cy.get(theme).scrollIntoView().focus().should('have.focus');
        cy.press(Cypress.Keyboard.Keys.SPACE);
        cy.get('html').should('have.attr','data-theme','dark');
        cy.get('html').should('have.css','color-scheme','dark');
        cy.get(shelves+' a').first().focus().should('have.focus');
        cy.press(Cypress.Keyboard.Keys.TAB);
        cy.get(shelves+' a').last().should('have.focus').and('have.css','outline-style','solid');
        cy.get(shelves+' ul').each(list=>expect(list[0].scrollWidth).to.be.at.most(list[0].clientWidth+1));
        cy.get(theme).scrollIntoView().focus().should('have.focus');
        cy.press(Cypress.Keyboard.Keys.SPACE);
        cy.get('html').should('have.attr','data-theme','light');
        cy.get('html').should('have.css','color-scheme','light');
      }
      cy.get(shelves+' a').first().focus().should('have.focus');
      cy.press(Cypress.Keyboard.Keys.ENTER);
      cy.location('pathname').should('eq','/shop/'+second);
      cy.get(shelves+' section').should('not.exist');
      cy.intercept('GET','**/api/products/*/related',{statusCode:503});
      visit('/shop/'+id,'en');
      cy.get('app-product-reviews').should('contain.text','No reviews published yet');
      cy.get('app-product-details h1').should('contain.text','Fixture');
      cy.get(shelves+' section').should('not.exist');
    });
  });
});

describe('D5c review eligibility on the isolated catalog', {scrollBehavior:'center'}, () => {
  const panel = 'app-product-reviews';
  function visit(role:'buyer'|'owner',code='en',moderate=false) {
    cy.task('a6Session',role,{log:false}).then((data:any) => {
      const id = data.fixture.product;
      cy.intercept('GET','**/api/products/'+id,{body:{id,name:'Synthetic D5c',price:30,productPhotos:[],description:'Test'}});
      cy.intercept('GET','**/api/productvariants/product/'+id,{body:[]});
      cy.intercept('GET','**/api/NotificationSubscription/check*',{body:false});
      cy.visit(moderate ? '/admin/operations/reviews' : '/shop/'+id,{onBeforeLoad(win) {
        win.localStorage.setItem('token',JSON.stringify(data.token));
        win.localStorage.setItem('ls-lang',JSON.stringify({code,dir:['fa','ar'].includes(code)?'rtl':'ltr',source:'user'}));
      }});
    });
    cy.get('#cookie-consent button.secondary').click();
  }

  it('distinguishes an intercepted unresolved decision and retries once using localized labels', () => {
    let calls = 0;
    cy.intercept('GET','**/api/products/*/review-eligibility',req => {
      calls++;
      req.reply({body:{enabled:true,canWrite:calls===2,canAppeal:false,mine:null,unresolved:calls!==2}});
    });
    visit('buyer');
    cy.get(panel).should('contain.text','couldn’t verify').and('not.contain.text','Writing is unavailable');
    cy.contains(panel+' button','Refresh').click();
    cy.contains(panel+' button','Write a review').should('be.visible');
    cy.then(() => expect(calls).to.equal(2));
    cy.viewport(390,844);
    for (const [locale,words] of [['de','noch nicht prüfen'],['fa','هنوز نتوانستیم'],['ar','لم نتمكن بعد']]) {
      visit('buyer',locale);
      cy.get('html').should('have.attr','dir',locale==='de'?'ltr':'rtl');
      cy.get(panel+' p[role=status]').should('contain.text',words);
      cy.get(panel+' p[role=status] button').should('be.enabled');
    }
  });

  it('submits using the older verified order behind twenty disputes and publishes after moderation', () => {
    // Spies only. Authentication, translations and every review response are served by Kestrel.
    cy.intercept('GET','**/api/products/*/review-eligibility').as('eligibility');
    cy.intercept('POST','**/api/products/*/reviews').as('submitOlder');
    visit('owner');
    cy.wait('@eligibility').its('response.body.canWrite').should('eq',false);
    cy.get(panel).should('contain.text','Writing is unavailable');
    visit('buyer');
    cy.wait('@eligibility').then(({response}) => {
      expect(response?.statusCode).to.equal(200);
      expect(response?.headers['cache-control']).to.include('no-store');
      expect(response?.body).to.deep.equal({enabled:true,canWrite:true,canAppeal:false,mine:null,unresolved:false});
    });
    cy.contains(panel+' button','Write a review').click();
    cy.get(panel+' input[type=radio]').first().check();
    cy.get(panel+' textarea').type('Synthetic historical purchase');
    cy.get(panel+' button[type=submit]').click();
    cy.wait('@submitOlder').its('response.statusCode').should('eq',200);
    cy.get(panel).should('contain.text','Awaiting moderation').and('not.contain.text','Writing is unavailable');
    visit('owner','en',true);
    cy.contains('article','Synthetic historical purchase').within(() => cy.contains('button','Approve').click());
    cy.contains('Decision recorded').should('be.visible');
    visit('buyer','de');
    cy.get(panel+' article').should('contain.text','Verifizierter Kauf').and('contain.text','Synthetic historical purchase');
    cy.get(panel+' meter').last().should('have.prop','value',1);
    cy.contains(panel+' button','Bewertung bearbeiten').should('exist');
  });
});
