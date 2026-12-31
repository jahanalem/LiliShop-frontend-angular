import { NgComponentOutlet } from '@angular/common';
import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap } from '@angular/router';
import { OperationsNavComponent, OperationsTextPipe } from './operations-ui';

// Reject malformed or repeated selectors before any desk interprets them as
// an omitted filter and requests the global queue or an unscoped child.
export function validWorkflowScope(query:ParamMap):boolean {
  const order = query.get('order');
  const page = query.get('page');
  const item = query.get('case');
  return ['order','case','page','filter'].every(key=>query.getAll(key).length<=1) &&
    (order===null || /^[1-9]\d*$/.test(order) && Number(order)<=2147483647) &&
    (page===null || /^\d+$/.test(page) && Number(page)<=100000) &&
    (item===null || /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(item));
}

// The six specialist screens take a snapshot of their initial selection. Recreate
// the form on query navigation so a late response cannot repopulate another order.
@Component({
  standalone:true, imports:[NgComponentOutlet,OperationsNavComponent,OperationsTextPipe],
  template:`@for (scope of [selection()]; track scope) {
    @if (scope && valid(scope)) {
      <ng-container *ngComponentOutlet="screen" />
    } @else {
      <app-ops-nav />
      <p role="alert">{{'InvalidFilters' | opsText}}</p>
    }
  }`
})
export class WorkflowOutletComponent {
  readonly valid = validWorkflowScope;
  private readonly route = inject(ActivatedRoute);
  readonly screen = this.route.snapshot.data['screen'];
  readonly selection = toSignal(this.route.queryParamMap);
}
