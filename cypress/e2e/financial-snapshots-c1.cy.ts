// Static production app, synthetic customer and intercepted API responses only.
describe('C1 customer order evidence', () => {
  const mixed = {
    treatment: 'Taxable', productDiscountMinor: 200, orderDiscountMinor: 101,
    netMinor: 2130, taxMinor: 270, grossMinor: 2400,
    rates: [
      { rateBps: 700, netMinor: 1123, taxMinor: 78, grossMinor: 1201 },
      { rateBps: 1900, netMinor: 1007, taxMinor: 192, grossMinor: 1199 },
    ],
  };
  const exempt = {
    ...mixed, treatment: 'SmallBusinessExempt', netMinor: 2400, taxMinor: 0,
    rates: [{ rateBps: 0, netMinor: 2400, taxMinor: 0, grossMinor: 2400 }],
  };

  function visit(financial: typeof mixed | null, language: string) {
    cy.intercept('**/api/**', request => {
      const path = new URL(request.url).pathname.split('/api/')[1];
      if (request.method !== 'GET') throw new Error('Unexpected API write');
      switch (path) {
        case 'account/currentuser':
          return request.reply({ body: { id: 1, token: 'synthetic-only', displayName: 'C1 Buyer', email: 'buyer@example.invalid', role: 'Member' } });
        case 'shop/currency':
          return request.reply({ body: { currency: 'eur' } });
        case 'localization/version':
          return request.reply({ body: { version: 1 } });
        case 'localization/' + language:
          return request.reply({ body: { culture: language, version: 1, entries: {
            'Finance.Vat': 'USt.', 'Finance.Exempt': 'معاف از مالیات', 'Finance.OrderDiscount': 'Bestellrabatt',
          } } });
        case 'orders/7001':
          return request.reply({ body: {
            id: 7001, status: 'Paid', currency: 'eur', subtotal: 18.99, shippingPrice: 5.01, total: 24,
            orderDate: '2026-12-01T10:00:00Z', shipToAddress: { firstName: 'C1', lastName: 'Buyer', countryCode: 'DE' },
            orderItems: [
              { productId: 1, productName: 'Coat', quantity: 1, price: financial ? 10 : 9.49, lineGross: 9.49, pictureUrl: '/favicon.ico' },
              { productId: 2, productName: 'Book', quantity: 2, price: financial ? 5 : 4.75, lineGross: 9.50, pictureUrl: '/favicon.ico' },
            ],
            financial,
          } });
        case 'orders/7001/invoice':
          return request.reply({ body: { orderId: 7001, invoiceNumber: 'C1-7001', issueDate: '2026-12-02', financial } });
        default:
          return request.reply({ body: [] });
      }
    });
    cy.visit('/orders/7001', { onBeforeLoad(win) {
      win.localStorage.setItem('token', JSON.stringify('synthetic-only'));
      win.localStorage.setItem('ls-lang', JSON.stringify({ code: language, dir: language === 'fa' ? 'rtl' : 'ltr', source: 'user' }));
    } });
    cy.contains('C1-7001').should('be.visible');
    cy.get('.order-total').should('contain.text', '24');
  }

  it('keeps the accepted discounted total across Delivery and Review without starting payment', () => {
    const basket = { id: 'c1-basket', items: [
      { id: 1, productVariantId: 7, productName: 'Coat', quantity: 1, price: 10, pictureUrl: '/favicon.ico' },
      { id: 2, productVariantId: 8, productName: 'Book', quantity: 2, price: 5, pictureUrl: '/favicon.ico' },
    ] };
    cy.intercept('**/api/**', request => {
      const path = new URL(request.url).pathname.split('/api/')[1];
      if (path === 'checkout/shipping-quotes' && request.method === 'POST') {
        return request.reply({ body: {
          id: 'c1-offer', requestKey: 'synthetic', deliveryMethodId: 1, currency: 'eur', ruleVersion: 'test',
          service: 'standard', expiresAt: new Date(Date.now() + 600000).toISOString(),
          subtotal: 18.99, shipping: 5.01, total: 24, financial: mixed, financialHash: 'A'.repeat(64),
          lines: [
            { productId: 1, variantId: 7, quantity: 1, unitPriceMinor: 1000 },
            { productId: 2, variantId: 8, quantity: 2, unitPriceMinor: 500 },
          ],
        } });
      }
      if (path === 'basket') return request.reply({ body: basket });
      if (request.method !== 'GET') throw new Error('Unexpected API write');
      switch (path) {
        case 'account/currentuser':
          return request.reply({ body: { id: 1, displayName: 'C1 Buyer', email: 'buyer@example.invalid', emailConfirmed: true, token: 'synthetic-only', role: 'Member' } });
        case 'account/address':
          return request.reply({ body: { firstName: 'C1', lastName: 'Buyer', street: 'Example 12', city: 'Ort',
            state: 'Sachsen', zipCode: '01234', countryCode: 'DE' } });
        case 'shop/currency':
          return request.reply({ body: { currency: 'eur' } });
        case 'checkout/shipping-mode':
          return request.reply({ body: { requiresQuote: true } });
        case 'checkout/availability':
          return request.reply({ body: { canStart: false } });
        case 'checkout/payment-configuration':
          return request.reply({ statusCode: 503, body: { code: 'payment_form_unavailable' } });
        case 'localization/version':
          return request.reply({ body: { version: 1 } });
        case 'localization/en':
          return request.reply({ body: { culture: 'en', version: 1, entries: { 'Finance.OrderDiscount': 'Order discount' } } });
        default:
          return request.reply({ body: [] });
      }
    });
    cy.visit('/basket', { onBeforeLoad(win) {
      win.localStorage.setItem('token', JSON.stringify('synthetic-only'));
      win.localStorage.setItem('basket_id', JSON.stringify(basket.id));
      win.localStorage.setItem('ls-lang', JSON.stringify({ code: 'en', dir: 'ltr', source: 'user' }));
    } });
    cy.get('button[routerLink="/checkout"]').click();
    cy.get('app-checkout-address button[cdkStepperNext]').should('be.enabled').click();
    cy.get('app-checkout-delivery button[cdkStepperNext]').should('be.disabled');
    cy.get('app-financial-summary').should('contain.text', 'Order discount').and('contain.text', '€1.01');
    cy.get('.order-total').should('contain.text', '€24.00');
    cy.get('app-checkout-shipping-quote button').click();
    cy.get('app-checkout-delivery button[cdkStepperNext]').should('be.enabled').click();
    cy.get('app-checkout-review').should('contain.text', 'Coat').and('contain.text', 'Book');
    cy.get('app-financial-summary').should('contain.text', '€21.30');
    cy.get('.order-total').should('contain.text', '€24.00');
  });

  it('displays the two approved VAT buckets and the allocation on a narrow screen', () => {
    cy.viewport(390, 844);
    visit(mixed, 'de');
    cy.get('app-financial-summary').should('contain.text', '7%').and('contain.text', '19%')
      .and('contain.text', 'Bestellrabatt').and('contain.text', 'USt.');
  });

  it('shows the Persian exemption label without a VAT rate', () => {
    visit(exempt, 'fa');
    cy.get('app-financial-summary').should('contain.text', 'معاف از مالیات').and('not.contain.text', '%');
  });

  it('does not infer an exemption or a rate for a legacy purchase', () => {
    visit(null, 'en');
    cy.get('app-financial-summary').should('have.text', '');
  });
});
