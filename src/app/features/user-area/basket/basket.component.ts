import { ShopCurrencyService } from 'src/app/core/services/shop-currency.service';
import { OrderTotalsComponent } from 'src/app/shared/components/order-totals/order-totals.component';
import { BasketSummaryComponent } from 'src/app/shared/components/basket-summary/basket-summary.component';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';

import { RouterModule } from '@angular/router';
import { ChangeDetectionStrategy, Component, OnInit, signal, inject } from '@angular/core';
import { BasketService } from 'src/app/core/services/basket.service';
import { IBasket, IBasketItem, IBasketTotals } from 'src/app/shared/models/basket';
import { TranslatePipe } from 'src/app/core/i18n/translate.pipe';
import { TranslationKeys } from 'src/app/core/i18n/translation-keys';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { GuestApi, guestHost } from '../checkout/guest/guest-api';

@Component({
    selector: 'app-basket',
    templateUrl: './basket.component.html',
    styleUrls: ['./basket.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: true,
  imports: [TranslatePipe, RouterModule, OrderTotalsComponent, BasketSummaryComponent, MatButtonModule, MatIconModule, MatCardModule]
})
export class BasketComponent implements OnInit {
  readonly shopCurrency = inject(ShopCurrencyService);
  protected readonly TranslationKeys = TranslationKeys;

  private basketService = inject(BasketService);
  readonly guest = signal(false);
  readonly orderPilot = location.protocol === 'https:' && location.hostname === 'localhost';

  constructor() {
    if (guestHost()) inject(GuestApi).inspect().pipe(takeUntilDestroyed()).subscribe({
      next: s => this.guest.set(guestHost() && (s.canStart === true || !!s.csrf)),
      error: () => this.guest.set(false)
    });
  }

  basket = signal<IBasket | null>(null);
  basketTotals = signal<IBasketTotals | null>(null);

  ngOnInit(): void {
    this.basketService.basket$.subscribe(basket => this.basket.set(basket));
    this.basketService.basketTotal$.subscribe(totals => this.basketTotals.set(totals));
  }

  removeBasketItem(item: IBasketItem) {
    this.basketService.removeItemFromBasket(item);
  }

  incrementItemQuantity(item: IBasketItem) {
    this.basketService.incrementItemQuantity(item);
  }

  decrementItemQuantity(item: IBasketItem) {
    this.basketService.decrementItemQuantity(item);
  }

}
