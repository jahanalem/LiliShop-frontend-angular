import { Routes } from '@angular/router';
import { OperationsListComponent } from './operations-list.component';
import { OperationsDetailComponent } from './operations-detail.component';
import { DispatchQueueComponent } from './dispatch-queue.component';
import { OperationsControlsComponent } from './operations-controls.component';

import { WorkflowOutletComponent } from './workflow-outlet.component';

export const OPERATIONS_ROUTES: Routes = [
  {path:'',pathMatch:'full',redirectTo:'checkouts'},
  {path:'reviews',loadComponent:()=>import('./review-queue.component').then(m=>m.ReviewQueueComponent)},
  {path:'workflow',loadComponent:()=>import('./workflow-queue.component').then(m=>m.WorkflowQueueComponent)},
  {path:'corrections',component:WorkflowOutletComponent,resolve:{screen:()=>import('./corrections.component').then(m=>m.CorrectionsComponent)}},
  {path:'refunds',component:WorkflowOutletComponent,resolve:{screen:()=>import('./refunds.component').then(m=>m.RefundsComponent)}},
  {path:'finance',component:WorkflowOutletComponent,resolve:{screen:()=>import('./finance.component').then(m=>m.FinanceComponent)}},
  {path:'warehouse',component:WorkflowOutletComponent,resolve:{screen:()=>import('./warehouse.component').then(m=>m.WarehouseComponent)}},
  {path:'returns',component:WorkflowOutletComponent,resolve:{screen:()=>import('./returns-queue.component').then(m=>m.ReturnsQueueComponent)}},
  {path:'cases',component:WorkflowOutletComponent,resolve:{screen:()=>import('./case-queue.component').then(m=>m.CaseQueueComponent)}},
  {path:'controls',component:OperationsControlsComponent},
  {path:'audit',component:OperationsListComponent,data:{kind:'audit'}},
  {path:'dispatch',component:DispatchQueueComponent},
  {path:'orders/:id',component:OperationsDetailComponent,data:{kind:'orders'}},
  ...['checkouts','inbox','mail'].flatMap(kind=>[
    {path:kind,component:OperationsListComponent,data:{kind}},
    {path:`${kind}/:id`,component:OperationsDetailComponent,data:{kind}},
  ]),
];
