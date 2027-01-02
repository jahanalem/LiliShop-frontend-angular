// Browser coverage of the real shop controls and wire contract. The SQL suite
// independently verifies which units actually qualify for these requests.
describe('E1 public product search', { scrollBehavior: 'center' }, () => {
  const box = '.search-field input';
  const title = '.product-card__title-link';
  const languages = [
    { code: 'en', nativeName: 'English', direction: 'ltr', isDefault: true },
    { code: 'de', nativeName: 'Deutsch', direction: 'ltr' },
    { code: 'fa', nativeName: 'فارسی', direction: 'rtl' }
  ];

  function visit(language = 'en') {
    cy.intercept('**/api/**', req => {
      const url = new URL(req.url);
      const path = url.pathname.slice(5);
      if (path === 'account/preferred-language' && req.method === 'PUT') return req.reply({ statusCode: 204 });
      expect(req.method).to.equal('GET');
      if (path === 'languages') return req.reply({ body: languages });
      if (path === 'shop/currency') return req.reply({ body: { currency: 'eur' } });
      if (path === 'localization/version') return req.reply({ body: { version: 1 } });
      if (path.startsWith('localization/')) return req.reply({ body: { version: 1, entries: {
        'Common.Close': 'Close', 'Nav.Shop': 'Shop', 'Shop.FiltersAndSort': 'Filter and sort',
        'Shop.SearchProducts': 'Search', 'Shop.NameOrSku': 'Name or exact SKU', 'Shop.NoProductsFound': 'No matching products',
        'Shop.LoadFailed': 'Search failed', 'Shop.RetrySearch': 'Try again', 'Shop.ClearAllFilters': 'Clear filters'
      } } });
      if (path === 'productattributes/all') return req.reply({ body: [
        { id: 1, name: 'Size', isFilterable: true, values: [
          { id: 101, name: 'Medium', isActive: true }, { id: 102, name: 'Large', isActive: true }
        ] },
        { id: 2, name: 'Color', isFilterable: true, values: [
          { id: 201, name: 'Yellow', isActive: true }, { id: 202, name: 'Black', isActive: true }
        ] }
      ] });
      if (path !== 'products') return req.reply({ body: [] });

      req.alias = 'catalog';
      const params = url.searchParams;
      expect(params.get('isActive')).to.equal('true');
      const code = req.headers['accept-language'];
      const term = params.get('search');
      const groups = params.getAll('attrValues');
      const page = Number(params.get('pageIndex'));
      const name = code === 'de' ? 'Grünes Hemd' : code === 'fa' ? 'پیراهن مشکی' : 'Nike Black Shirt';
      const empty = term === 'LS-BLK-L' && groups.includes('101');
      const count = empty ? 0 : term || groups.length ? 1 : 11;
      const item = { id: page === 1 ? 42 : 43, name: page === 1 ? name : 'Second page',
        price: 45, isActive: true, hasVariants: true, pictureUrl: '', productPhotos: [] };
      return req.reply({ body: { pageIndex: page, pageSize: 10, count, data: empty ? [] : [item] } });
    });
    cy.visit('/shop', { onBeforeLoad(win) {
      win.localStorage.setItem('ls-lang', JSON.stringify({ code: language, dir: 'ltr', source: 'user' }));
    } });
    cy.wait('@catalog').its('request.headers.accept-language').should('eq', language);
    cy.get('#cookie-consent button.secondary').click();
    cy.get(title).should('have.attr', 'href', '/shop/42');
  }

  function query(search: string | null, groups: string[] = [], page = '1') {
    cy.wait('@catalog').then(({ request }) => {
      const params = new URL(request.url).searchParams;
      expect(params.get('search')).to.equal(search);
      expect(params.getAll('attrValues')).to.deep.equal(groups);
      expect(params.get('pageIndex')).to.equal(page);
    });
  }

  it('searches after paging, preserves word order on the wire and clears back to browsing', () => {
    visit();
    cy.get('.mat-mdc-paginator-navigation-next').click();
    query(null, [], '2');
    cy.get(title).should('have.text', 'Second page');
    cy.get(box).type('  Shirt Nike black  {enter}');
    query('Shirt Nike black');
    cy.get(title).should('have.text', 'Nike Black Shirt');
    cy.get(box).clear().type('{enter}');
    query(null);
    cy.get('.mat-mdc-paginator-navigation-next').should('be.enabled');
  });

  it('keeps the SKU and the selected facet groups together, then resets them', () => {
    visit();
    cy.get(box).type('LS-BLK-L{enter}');
    query('LS-BLK-L');
    cy.contains('mat-checkbox label', 'Medium').click();
    cy.contains('mat-checkbox', 'Medium').find('input').should('be.checked');
    query('LS-BLK-L', ['101']);
    cy.get('.no-products-message').should('contain.text', 'No matching products');
    cy.contains('mat-checkbox label', 'Medium').click();
    query('LS-BLK-L');
    cy.contains('mat-checkbox label', 'Large').click();
    query('LS-BLK-L', ['102']);
    cy.contains('mat-checkbox label', 'Black').click();
    query('LS-BLK-L', ['102', '202']);
    cy.get(title).should('have.text', 'Nike Black Shirt');
    cy.get('.filter-actions button').click();
    query(null);
    cy.get(box).should('have.value', '');
    cy.get('.facet-values input:checked').should('not.exist');
  });

  it('submits a SKU from the mobile filter panel and leaves the product link unchanged', () => {
    cy.viewport(390, 844);
    visit();
    cy.get('.toggle-filters-button').click();
    cy.get(box).should('have.attr', 'placeholder', 'Name or exact SKU');
    cy.get(box).type('LS-YEL-M');
    cy.get('.search-field button[aria-label="Search"]').click();
    query('LS-YEL-M');
    cy.get('.filters-panel__header button[aria-label="Close"]').click();
    cy.get('.filters-panel').should('not.have.class', 'filters-panel--visible-mobile');
    cy.get(title).should('be.visible').and('have.attr', 'href', '/shop/42');
  });

  it('uses the active language, including after switching to an RTL catalog', () => {
    visit('de');
    cy.get(box).type('Grünes Hemd{enter}');
    query('Grünes Hemd');
    cy.get(title).should('have.text', 'Grünes Hemd');
    cy.get('.language-trigger').click();
    cy.get('.language-option[lang="fa"]').click();
    cy.wait('@catalog').its('request.headers.accept-language').should('eq', 'fa');
    cy.get('html').should('have.attr', 'dir', 'rtl');
    cy.get('#cookie-consent button.secondary').click();
    cy.get(box).type('پیراهن{enter}');
    query('پیراهن');
    cy.get(title).should('have.text', 'پیراهن مشکی');
  });
});
