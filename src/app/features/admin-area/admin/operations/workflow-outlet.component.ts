import { NgComponentOutlet } from '@angular/common';
import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';

// The six specialist screens take a snapshot of their initial selection. Recreate
// the form on query navigation so a late response cannot repopulate another order.
@Component({
  standalone:true, imports:[NgComponentOutlet],
  template:`@for (scope of [selection()]; track scope) {
    <ng-container *ngComponentOutlet="screen" />
  }`
})
export class WorkflowOutletComponent {
  private readonly route = inject(ActivatedRoute);
  readonly screen = this.route.snapshot.data['screen'];
  readonly selection = toSignal(this.route.queryParamMap);
}
