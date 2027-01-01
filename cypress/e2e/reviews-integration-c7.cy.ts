// The C7 host owns the SQL product and all review endpoints. Stub only unrelated catalog presentation.
describe('D3b customer and staff review journey', {scrollBehavior:'center'}, () => {
  const panel = 'app-product-reviews';
  function visit(role:'owner'|'buyer'|'other', code='en') {
    cy.task('a6Session',role,{log:false}).then((data:any) => {
      const id = data.fixture.product;
      cy.intercept('GET','**/api/products/'+id,{body:{id,name:'Synthetic D3b',price:30,productPhotos:[],description:'Test'}});
      cy.intercept('GET','**/api/productvariants/product/'+id,{body:[]});
      cy.intercept('GET','**/api/NotificationSubscription/check*',{body:false});
      cy.visit(role==='owner' ? '/admin/operations/reviews' : '/shop/'+id,{
        onBeforeLoad(win) {
          win.localStorage.setItem('token',JSON.stringify(data.token));
          win.localStorage.setItem('ls-lang',JSON.stringify({code,dir:['ar','fa'].includes(code)?'rtl':'ltr',source:'user'}));
        }
      });
    });
    cy.get('#cookie-consent button.secondary').click();
  }

  it('publishes a one-star review, keeps the approved revision during editing and supports both RTL cultures', () => {
    cy.intercept('POST','**/api/products/*/reviews').as('submitReview');
    cy.intercept('PUT','**/api/reviews/*').as('editReview');
    visit('other');
    cy.get(panel).should('contain.text','No reviews published yet').and('contain.text','Writing is unavailable');
    cy.contains(panel+' button','Write a review').should('not.exist');
    visit('buyer');
    cy.contains(panel+' button','Write a review').click();
    cy.get(panel+' input[type=radio]').should('have.length',5).first().focus().type(' ').should('be.checked');
    cy.get(panel+' textarea').type('Synthetic one star');
    cy.get(panel+' button[type=submit]').click();
    cy.wait('@submitReview').its('response.statusCode').should('eq',200);
    cy.get(panel).should('contain.text','Awaiting moderation');
    visit('owner');
    cy.contains('article','Synthetic one star').within(() => cy.contains('button','Approve').click());
    cy.contains('Decision recorded').should('be.visible');
    visit('buyer','de');
    cy.get(panel+' article').should('contain.text','Verifizierter Kauf').and('contain.text','Synthetic one star');
    cy.get(panel+' meter').last().should('have.prop','value',1);
    cy.get(panel+' select').first().select(5);
    cy.get(panel+' article').should('not.exist');
    cy.get(panel+' select').first().select(1);
    cy.get(panel+' select').eq(1).select('low');
    cy.get(panel+' article').should('have.length',1);
    cy.contains(panel+' button','Bewertung bearbeiten').click();
    cy.get(panel+' textarea').clear().type('Replacement held for approval');
    cy.get(panel+' button[type=submit]').click();
    cy.wait('@editReview').its('response.statusCode').should('eq',200);
    cy.get(panel+' article').should('contain.text','Synthetic one star').and('not.contain.text','Replacement');
    cy.viewport(390,844);
    for (const [code,badge] of [['fa','خرید تأییدشده'],['ar','شراء موثّق']]) {
      visit('buyer',code);
      cy.get('html').should('have.attr','dir','rtl');
      cy.get(panel+' article').should('contain.text',badge);
      cy.get(panel+' article p').should('have.attr','dir','auto');
      cy.get(panel+' .reviews').then(el => expect(el[0].scrollWidth).to.be.at.most(el[0].clientWidth+1));
    }
  });
});
