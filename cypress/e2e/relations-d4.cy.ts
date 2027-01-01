// Run through relations-d4.cjs with the isolated HTTPS fixture. Product metadata
// is synthetic. All relation, authorization and review requests reach Kestrel.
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
      cy.viewport(390,844);
      for (const [code,title] of [['fa','محصولات مشابه'],['ar','منتجات مشابهة']]) {
        visit('/shop/'+id,code);
        cy.get('html').should('have.attr','dir','rtl');
        cy.get(shelves+' section').should('have.length',2);
        cy.get(shelves+' h2').first().should('have.text',title);
        cy.get(shelves+' a').first().should('contain.text','D4-'+id+'-1').and('have.attr','href','/shop/'+second);
        cy.get(shelves+' a').last().should('have.attr','href','/shop/'+third);
        cy.get(shelves+' strong').first().invoke('text').should('match',/31|۳۱|٣١/);
        cy.get(shelves+' ul').first().then(el=>expect(el[0].scrollWidth).to.be.at.most(el[0].clientWidth+1));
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
