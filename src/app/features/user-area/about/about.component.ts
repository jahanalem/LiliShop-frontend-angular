import { Component, ChangeDetectionStrategy } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatExpansionModule } from '@angular/material/expansion';
import { AfterSalesDetailsComponent } from './after-sales-details.component';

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
