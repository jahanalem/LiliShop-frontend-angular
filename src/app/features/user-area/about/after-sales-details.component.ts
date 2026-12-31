import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-after-sales-details',
  standalone: true,
  imports: [MatIconModule],
  templateUrl: './after-sales-details.component.html',
  styleUrl: './after-sales-details.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AfterSalesDetailsComponent {}
