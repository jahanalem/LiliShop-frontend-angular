import { Routes } from '@angular/router';
import { OperationsListComponent } from './operations-list.component';
import { OperationsDetailComponent } from './operations-detail.component';
import { DispatchQueueComponent } from './dispatch-queue.component';
import { OperationsControlsComponent } from './operations-controls.component';

export const OPERATIONS_ROUTES: Routes = [
  {path:'',pathMatch:'full',redirectTo:'checkouts'},
  {path:'corrections',loadComponent:()=>import('./corrections.component').then(m=>m.CorrectionsComponent)},
  {path:'refunds',loadComponent:()=>import('./refunds.component').then(m=>m.RefundsComponent)},
  {path:'finance',loadComponent:()=>import('./finance.component').then(m=>m.FinanceComponent)},
  {path:'warehouse',loadComponent:()=>import('./warehouse.component').then(m=>m.WarehouseComponent)},
  {path:'returns',loadComponent:()=>import('./returns-queue.component').then(m=>m.ReturnsQueueComponent)},
  {path:'cases',loadComponent:()=>import('./case-queue.component').then(m=>m.CaseQueueComponent)},
  {path:'controls',component:OperationsControlsComponent},
  {path:'audit',component:OperationsListComponent,data:{kind:'audit'}},
  {path:'dispatch',component:DispatchQueueComponent},
  {path:'orders/:id',component:OperationsDetailComponent,data:{kind:'orders'}},
  ...['checkouts','inbox','mail'].flatMap(kind=>[
    {path:kind,component:OperationsListComponent,data:{kind}},
    {path:`${kind}/:id`,component:OperationsDetailComponent,data:{kind}},
  ]),
];
