import { HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { from, switchMap, take, tap, takeUntil } from 'rxjs';
import { environment } from 'src/environments/environment';
import { AccountService } from '../services/account.service';
import { identityChanged } from '../services/workflow.service';

// The UI's existing retry buttons retain the complete original request in memory.
// Across a reload retain only the opaque command ID indexed by an exact-input digest.
// Never store a declaration, amount, token, reason or customer identity in the clear.
async function replaySlot(principal:string, path:string, body:Record<string,unknown>) {
  const {commandId, ...payload} = body;
  try {
    const input = JSON.stringify([principal,path,payload]);
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));
    const key = 'ls-work-v1-'+Array.from(new Uint8Array(digest)).join('.');
    const prior = sessionStorage.getItem(key);
    const id = prior && /^[a-f0-9-]{36}$/i.test(prior) ? prior : String(commandId);
    sessionStorage.setItem(key,id);
    return {id,release:()=>{
      try { if (sessionStorage.getItem(key)===id) sessionStorage.removeItem(key); } catch { /* optional */ }
    }};
  } catch { return null; }
}

export const workflowReplayInterceptor:HttpInterceptorFn = (request,next) => {
  const body = request.body as Record<string,unknown>|null;
  if (request.method!=='POST' || !request.url.startsWith(environment.apiUrl) ||
      typeof body?.['commandId']!=='string' || 'activatedAt' in body) return next(request);
  const path = request.url.slice(environment.apiUrl.length);
  if (!/^(operations\/(finance|refunds|corrections|warehouse|cases|orders|returns)\/|orders\/\d+\/(cases|returns\/)|returns\/[^/]+\/evidence$)/.test(path))
    return next(request);
  const account = inject(AccountService);
  return account.currentUser$.pipe(take(1), switchMap(user=>{
    if (!user) return next(request);
    return from(replaySlot(String(user.id ?? user.email),request.urlWithParams,body)).pipe(switchMap(slot=>{
      if (!slot) return next(request);
      return next(request.clone({body:{...body,commandId:slot.id}})).pipe(tap({
        next:event=>{ if (event instanceof HttpResponse) slot.release(); },
        error:e=>{ if ([400,404,409,422].includes(e.status)) slot.release(); }
      }));
    }));
  }), takeUntil(identityChanged(account)));
};
