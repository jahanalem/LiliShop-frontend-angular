describe('Registered address book and review', {scrollBehavior:'center'}, () => {
  const local = {
  "en": {
    "AddressBook.Title": "Address book",
    "AddressBook.Empty": "You have no saved addresses.",
    "AddressBook.DefaultShipping": "Default shipping",
    "AddressBook.DefaultBilling": "Default billing",
    "AddressBook.Conflict": "This address has changed. Reload your addresses and try again.",
    "AddressBook.CheckoutChanged": "A saved address changed. Reload your addresses and review the delivery and billing details again.",
    "AddressBook.PickBilling": "Saved billing address",
    "AddressBook.PickShipping": "Saved shipping address"
  },
  "de": {
    "AddressBook.Title": "Adressbuch",
    "AddressBook.Empty": "Sie haben keine gespeicherten Adressen.",
    "AddressBook.DefaultShipping": "Standardlieferadresse",
    "AddressBook.DefaultBilling": "Standardrechnungsadresse",
    "AddressBook.Conflict": "Diese Adresse wurde geändert. Laden Sie die Adressen neu und versuchen Sie es erneut.",
    "AddressBook.CheckoutChanged": "Eine gespeicherte Adresse wurde geändert. Laden Sie die Adressen neu und prüfen Sie Liefer- und Rechnungsdaten erneut.",
    "AddressBook.PickBilling": "Gespeicherte Rechnungsadresse",
    "AddressBook.PickShipping": "Gespeicherte Lieferadresse"
  },
  "fa": {
    "AddressBook.Title": "دفترچه نشانی",
    "AddressBook.Empty": "هیچ نشانی ذخیره‌شده‌ای ندارید.",
    "AddressBook.DefaultShipping": "نشانی پیش‌فرض ارسال",
    "AddressBook.DefaultBilling": "نشانی پیش‌فرض صورتحساب",
    "AddressBook.Conflict": "این نشانی تغییر کرده است. نشانی‌ها را دوباره بارگیری و تلاش کنید.",
    "AddressBook.CheckoutChanged": "یک نشانی ذخیره‌شده تغییر کرده است. نشانی‌ها را دوباره بارگیری کنید و اطلاعات ارسال و صورتحساب را بررسی کنید.",
    "AddressBook.PickBilling": "نشانی صورتحساب ذخیره‌شده",
    "AddressBook.PickShipping": "نشانی ارسال ذخیره‌شده"
  },
  "ar": {
    "AddressBook.Title": "دفتر العناوين",
    "AddressBook.Empty": "ليس لديك عناوين محفوظة.",
    "AddressBook.DefaultShipping": "عنوان الشحن الافتراضي",
    "AddressBook.DefaultBilling": "عنوان الفوترة الافتراضي",
    "AddressBook.Conflict": "تغيّر هذا العنوان. أعد تحميل العناوين وحاول مجددًا.",
    "AddressBook.CheckoutChanged": "تغيّر عنوان محفوظ. أعد تحميل العناوين وراجع تفاصيل الشحن والفوترة مرة أخرى.",
    "AddressBook.PickBilling": "عنوان الفوترة المحفوظ",
    "AddressBook.PickShipping": "عنوان الشحن المحفوظ"
  }
} as const;
  const sample = { firstName:'Synthetic',lastName:'Buyer',street:'Example 12',city:'Berlin',state:'Berlin',zipCode:'10115',countryCode:'DE' };
  const rows = [
    {id:71,revision:0,label:'First',address:sample,isDefaultShipping:true,isDefaultBilling:false},
    {id:72,revision:1,label:'Second',address:{...sample,street:'Invoice 34'},isDefaultShipping:false,isDefaultBilling:true},
  ];
  const basket = { id:'synthetic-d2c-basket',items:[{
    id:40,productVariantId:41,productName:'Synthetic',price:40,quantity:1,pictureUrl:'/favicon.ico'
  }] };

  function arrange(locale: keyof typeof local, empty = false) {
    cy.intercept('**/api/**', request => {
      const url = new URL(request.url);
      const path = url.pathname;
      if (request.method !== 'GET') throw new Error('Unsupported request in the isolated address fixture');
      if (path === '/api/account/currentuser') return request.reply({body:{id:1,displayName:'Synthetic',
        role:'Standard',email:'synthetic@example.test',emailConfirmed:true,token:'synthetic-only'}});
      if (path === '/api/account/addresses') return request.reply({body:empty ? [] : rows});
      if (path === '/api/account/address') return request.reply({body:sample});
      if (path === '/api/basket') return request.reply({body:basket});
      if (path === '/api/shop/currency') return request.reply({body:{currency:'eur'}});
      if (path === '/api/localization/version') return request.reply({body:{version:1}});
      if (path === '/api/localization/'+locale) return request.reply({body:{culture:locale,version:1,entries:{
        ...local[locale], 'Checkout.GoToDelivery':'Continue to delivery',
      }}});
      if (path === '/api/checkout/shipping-mode') return request.reply({body:{requiresQuote:true}});
      if (path === '/api/checkout/availability') return request.reply({body:{canStart:false}});
      if (path === '/api/checkout/payment-configuration') return request.reply({statusCode:503,body:{}});
      return request.reply({body:[]});
    });
  }

  function visit(path: string, locale: keyof typeof local) {
    const direction = locale === 'fa' || locale === 'ar' ? 'rtl' : 'ltr';
    cy.visit(path,{onBeforeLoad(win) {
      win.localStorage.setItem('ls-lang',JSON.stringify({code:locale,dir:direction,source:'user'}));
      win.localStorage.setItem('token',JSON.stringify('synthetic-only'));
      win.localStorage.setItem('basket_id',JSON.stringify(basket.id));
    }});
    cy.contains('button','Decline').click();
    cy.get('html').should('have.attr','dir',direction);
  }

  for (const locale of ['de','fa','ar'] as const) {
    it(`displays the address book and independent defaults in ${locale}`, () => {
      arrange(locale);
      visit('/account/addresses',locale);
      cy.get('app-address-book h1').should('contain.text',local[locale]['AddressBook.Title']);
      cy.get('[data-cy=default-shipping][aria-pressed=true]').should('have.length',1)
        .and('contain.text',local[locale]['AddressBook.DefaultShipping']);
      cy.get('[data-cy=default-billing][aria-pressed=true]').should('have.length',1)
        .and('contain.text',local[locale]['AddressBook.DefaultBilling']);
    });
  }

  it('distinguishes a selected quote from manual entry and requires review for a changed selection', () => {
    arrange('en');
    cy.intercept('POST','**/api/checkout/shipping-quotes', request => {
      expect(request.body.addressSelection).to.deep.equal({shipping:{id:71,revision:0},billing:{id:72,revision:1}});
      expect(request.body.shipToAddress.street).to.equal('Example 12');
      expect(request.body.billToAddress.street).to.equal('Invoice 34');
      request.reply({statusCode:409,body:{code:'saved_address_changed'}});
    }).as('staleQuote');
    visit('/checkout','en');
    cy.get('[data-cy=saved-shipping]').should('have.value','71');
    cy.get('[data-cy=saved-billing]').should('have.value','72');
    cy.contains('button','Continue to delivery').click();
    cy.wait('@staleQuote');
    cy.get('[role=alert]').should('contain.text',local.en['AddressBook.CheckoutChanged']);
  });

  it('can review a manual shipping address using the same address for billing', () => {
    arrange('en',true);
    cy.intercept('POST','**/api/checkout/shipping-quotes', request => {
      expect(request.body.addressSelection).to.be.undefined;
      expect(request.body.billToAddress).to.be.undefined;
      expect(request.body.shipToAddress.street).to.equal('Manual 21');
      request.reply({statusCode:409,body:{code:'shipping_quote_outdated'}});
    }).as('manualQuote');
    visit('/checkout','en');
    cy.get('app-checkout-address app-text-input input').eq(2).clear().type('Manual 21');
    cy.contains('button','Continue to delivery').click();
    cy.wait('@manualQuote');
  });
});
