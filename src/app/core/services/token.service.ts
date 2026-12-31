import { Injectable } from '@angular/core';
import { Observable, finalize, shareReplay } from 'rxjs';

// A negative guard against replay across principals. Only the API validates a JWT
// and grants access. Never authorize a request based on browser-decoded claims.
function sessionIdentity(token:string | null):string | null {
  if (!token) return null;
  try {
    const body = token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    const claims = JSON.parse(atob(body));
    if (!claims.nameid || !claims.role || !claims.SecurityStamp) return null;
    return JSON.stringify([claims.nameid,claims.role,claims.SecurityStamp]);
  } catch { return null; }
}

export function sameSession(previous:string | null, current:string | null):boolean {
  if (!previous || !current) return false;
  if (previous===current) return true;
  const identity = sessionIdentity(previous);
  return identity!==null && identity===sessionIdentity(current);
}

@Injectable({
  providedIn: 'root',
})
export class TokenService {
  private pending?:Observable<string>;

  // Share one finite HTTP response. A pending caller must never consume the
  // previous refresh value or stay subscribed to a later refresh cycle.
  refresh(load:()=>Observable<string>):Observable<string> {
    return this.pending ??= load().pipe(
      finalize(()=>{ this.pending=undefined; }),
      shareReplay({bufferSize:1,refCount:true})
    );
  }
}
