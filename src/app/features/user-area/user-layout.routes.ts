import { Routes } from '@angular/router';
import { UserLayoutComponent } from './user-layout.component';
import { authGuard } from 'src/app/core/guards/auth.guard';

export const USER_LAYOUT_ROUTES: Routes = [
  {
    path: '',
    component: UserLayoutComponent,
    data: { breadcrumb: 'Nav.Home' },
    children: [
      { path: '', redirectTo: 'shop', pathMatch: 'full' },
      { path: 'withdrawal', loadComponent: () => import('src/app/shared/components/returns/declaration.component').then(m => m.DeclarationComponent), data: {breadcrumb: { skip:true }} },
      { path: 'shop', loadChildren: () => import('./shop/shop.routes').then(m => m.SHOP_ROUTES), data: { breadcrumb: 'Nav.Shop' } },
      { path: 'basket', loadChildren: () => import('./basket/basket.routes').then(m => m.BASKET_ROUTES), data: { breadcrumb: 'Nav.MyCart' } },
      { path: 'guest-order', loadComponent: () => import('./orders/guest-order/guest-order.component').then(m => m.GuestOrderComponent), data: { breadcrumb: 'GuestOrder.Order' } },
      { path: 'guest-checkout', loadComponent: () => import('./checkout/guest/guest-checkout.component').then(m => m.GuestCheckoutComponent), data: { breadcrumb: 'Checkout.Guest.Title' } },
      { path: 'checkout', canMatch: [authGuard], loadChildren: () => import('./checkout/checkout.routes').then(m => m.CHECKOUT_ROUTES), data: { breadcrumb: 'Checkout.Title' } },
      { path: 'account', loadChildren: () => import('./account/account.routes').then(m => m.ACCOUNT_ROUTES), data: { breadcrumb: { skip: true } } },
      { path: 'orders', canMatch: [authGuard], loadChildren: () => import('./orders/orders.routes').then(m => m.ORDERS_ROUTES), data: { breadcrumb: 'Nav.MyOrders' } },
      { path: 'about', loadChildren: () => import('./about/about.routes').then(m => m.ABOUT_ROUTES), data: { breadcrumb: 'Nav.About' } },
      { path: 'contact', loadChildren: () => import('./contact/contact.routes').then(m => m.CONTACT_ROUTES), data: { breadcrumb: 'Nav.Contact' } },
      { path: 'price-drop-subscriptions', loadComponent: () => import('./profile/user-price-drop-subscriptions/user-price-drop-subscriptions.component').then((c) => c.UserPriceDropSubscriptionsComponent), data: { breadcrumb: 'My Subscriptions' } }
    ]
  }
];
