import { Component, ChangeDetectionStrategy, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatExpansionModule } from '@angular/material/expansion';
import { AfterSalesDetailsComponent } from './after-sales-details.component';
import { LanguageService } from 'src/app/core/services/language.service';
import { TranslationService } from 'src/app/core/i18n/translation.service';

// Keep the guide readable while the catalog loads or before a new seed is merged.
const shoppingFallback = {
  Package: 'Package D',
  Title: 'Shopping experience',
  Guide: 'Read the shopping guide (English)',
  Status: 'A PayPal sandbox purchase was verified through invoice delivery. Wallet and guest checkout tests used simulations. Final verification and commercial activation are pending.',
  Payment: 'One payment form',
  PaymentText: 'Choose a card or PayPal in the unified test checkout. Eligible devices can also show Apple Pay or Google Pay in separate wallet tests.',
  Guest: 'Guest checkout',
  GuestText: 'Buy without creating an account, recover an order by email and choose whether to link it to a verified account.',
  Address: 'Saved addresses',
  AddressText: 'Keep separate shipping and billing defaults or enter a new address for a single order.',
  Parcel: 'Parcel delivery',
  ParcelText: 'Staff can verify each parcel separately, so a split order can show which items have arrived.',
  Review: 'Verified reviews',
  ReviewText: 'Reviews connect a purchase to delivery evidence. Editors can check a change while the approved review stays visible.',
  Related: 'Related products',
  RelatedText: 'Compare similar items or find pieces that go together. Administrators choose pairings and the shop checks availability.',
  New: 'New',
};

type ShoppingKey = keyof typeof shoppingFallback;

// Brand SVG icons (linkedin, github, xing, facebook) are registered
// app-wide by IconService.

@Component({
  selector: 'app-about',
  templateUrl: './about.component.html',
  styleUrls: ['./about.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [MatButtonModule, MatIconModule, MatExpansionModule, MatChipsModule, AfterSalesDetailsComponent]
})
export class AboutComponent {
  private readonly translations = inject(TranslationService);
  protected readonly language = inject(LanguageService);
  protected readonly shoppingGuide =
    'https://github.com/jahanalem/LinkedIn2GitHub/blob/main/0075_LiliShop_Package_D_Shopping_Experience.md';

  protected readonly shopping = [
    { icon: 'payments', title: 'Payment', text: 'PaymentText', section: '4-one-payment-experience-with-several-ways-to-pay' },
    { icon: 'person_outline', title: 'Guest', text: 'GuestText', section: '8-getting-back-to-an-order-and-linking-it' },
    { icon: 'location_on', title: 'Address', text: 'AddressText', section: '9-addresses-that-can-change-after-the-sale' },
    { icon: 'local_shipping', title: 'Parcel', text: 'ParcelText', section: '10-a-dispatch-scan-and-a-received-parcel' },
    { icon: 'rate_review', title: 'Review', text: 'ReviewText', section: '11-who-can-write-a-verified-review' },
    { icon: 'checkroom', title: 'Related', text: 'RelatedText', section: '13-a-small-explainable-recommendation-system' },
  ] as const;

  protected shoppingLabel(key: ShoppingKey): string {
    const id = 'About.Shopping.' + key;
    const value = this.translations.translate(id);
    return value === id ? shoppingFallback[key] : value;
  }

  protected readonly packageCGuide =
    'https://github.com/jahanalem/LinkedIn2GitHub/blob/main/0074_LiliShop_Package_C_Returns_Refunds_VAT_and_Invoice_Corrections_Guide_EN.md';

  protected readonly afterSales = [
    {
      icon: 'calculate',
      title: 'VAT & financial accuracy',
      description: 'Checkout saves the prices, discounts, shipping and VAT the buyer accepted. Later tax changes leave those totals intact.',
      link: 'How totals are allocated',
      section: '6-c1-from-a-gross-price-to-a-frozen-purchase',
    },
    {
      icon: 'event_busy',
      title: 'Order cancellations',
      description: 'Customers can cancel all or part of an eligible order. A pending stop keeps the warehouse from sending those items.',
      link: 'How cancellations work',
      section: '7-c2a-stopping-a-checkout-or-a-parcel',
    },
    {
      icon: 'assignment_return',
      title: 'Returns & withdrawal',
      description: 'Buyers can request a return for selected items or the whole order. They can also declare a statutory withdrawal without signing in.',
      link: 'How requests differ',
      section: '8-c2b-recording-a-withdrawal-or-a-return',
    },
    {
      icon: 'fact_check',
      title: 'Inspection & stock recovery',
      description: 'Staff record what arrived and inspect each item. Only approved goods go back on sale, even when a parcel contains damaged items.',
      link: 'How stock is restored',
      section: '9-c3-what-the-warehouse-can-prove',
    },
    {
      icon: 'payments',
      title: 'Refunds & reconciliation',
      description: 'A payment can be refunded in full or in several parts. Checking Stripe for earlier refunds helps prevent duplicate payments.',
      link: 'How refunds are verified',
      section: '12-c4b-sending-a-refund-and-checking-stripe',
    },
    {
      icon: 'receipt_long',
      title: 'Invoice corrections',
      description: 'Each approved credit can have its own correction document. Buyers can download the archived PDF alongside the original invoice.',
      link: 'How credits are documented',
      section: '11-c5-issuing-and-delivering-a-correction',
    },
  ];
}
