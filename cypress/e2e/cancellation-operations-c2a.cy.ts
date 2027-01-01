// Static production app and a synthetic operations queue. No API traffic leaves the browser.
describe('C2a cancellation operations', {scrollBehavior:'center'}, () => {
  function visit(role: 'SuperAdmin' | 'Member') {
    const row = {id:'12345678-0000-4000-8000-012345678900', state:'Review', remedy:'None', kind:'Checkout',
      receivedAt:'2026-12-01T10:00:00Z', orderId:7001, cursor:9};
    const sent: unknown[] = [];
    let queued = false;
    cy.intercept('**/api/**', request => {
      const path = new URL(request.url).pathname.split('/api/')[1];
      if (path.startsWith('operations/') && role !== 'SuperAdmin') throw new Error('Unauthorized API request');
      if (request.method === 'POST' && path === 'operations/cases/' + row.id + '/retry') {
        expect(request.body.reason).to.equal('Recheck saved intent');
        expect(request.body.expectedRevision).to.equal(5);
        expect(request.body.commandId).to.be.a('string');
        sent.push(request.body);
        queued = true;
        if (sent.length === 1) return request.reply({statusCode:503, body:{}});
        expect(request.body).to.deep.equal(sent[0]);
        return request.reply({body:{caseId:row.id, revision:6}});
      }
      if (request.method !== 'GET') throw new Error('Unexpected API write');
      switch (path) {
        case 'account/currentuser':
          return request.reply({body:{id:3, token: 'synthetic-only', displayName:'Test', email:'staff@example.invalid', role}});
        case 'authorization/policies/':
        case 'authorization/policies':
          return request.reply({body:{RequireSuperAdminRole:['SuperAdmin'], RequireAtLeastAdminPanelViewerRole:['SuperAdmin']}});
        case 'shop/currency':
          return request.reply({body:{currency:'eur'}});
        case 'localization/version':
          return request.reply({body:{version:1}});
        case 'localization/en':
          return request.reply({body:{culture:'en',version:1,entries:{}}});
        case 'operations/cases':
          return request.reply({body:[queued ? {...row, state:'Pending'} : row]});
        case 'operations/cases/' + row.id:
          return request.reply({body:{case:{...row,revision:5,items:[],messages:[]},attempts:1,
            events:[{id:1,actorId:0,action:'Review',reason:'ProviderCancellationPaused',recordedAt:row.receivedAt}]}});
        default: return request.reply({body:[]});
      }
    });
    cy.visit('/admin/operations/cases', {onBeforeLoad(win) {
      win.localStorage.setItem('token',JSON.stringify('synthetic-only'));
      win.localStorage.setItem('ls-lang',JSON.stringify({code:'en',dir:'ltr',source:'user'}));
    }});
    return sent;
  }

  it('only retries an attributed command and refreshes the queue after acknowledgement', () => {
    const sent = visit('SuperAdmin');
    cy.get('app-case-queue').within(() => {
      cy.contains('button','Cancellation under review').click();
      cy.contains('ProviderCancellationPaused').scrollIntoView().should('be.visible');
      cy.contains('button','Retry the same request').should('be.disabled');
      cy.get('mat-label').click();
      cy.get('input[required]').type('Recheck saved intent');
      cy.contains('button','Retry the same request').click();
      cy.get('[role=alert]').should('contain.text','No confirmation received');
      cy.get('input[required]').should('be.disabled');
      cy.contains('button','Retry the same request').click();
      cy.contains('button','Cancellation pending').scrollIntoView().should('be.visible').then(() => expect(sent).to.have.length(2));
    });
  });

  it('keeps customer accounts out of the admin queue', () => {
    visit('Member');
    cy.location('pathname').should('not.include','/admin/operations');
    cy.get('app-case-queue').should('not.exist');
  });
});
