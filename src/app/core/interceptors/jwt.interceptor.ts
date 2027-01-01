import { inject } from '@angular/core';
import { HttpRequest, HttpEvent, HttpInterceptorFn, HttpHandlerFn } from '@angular/common/http';
import { Observable, catchError, map, of, switchMap, throwError } from 'rxjs';
import { StorageService } from '../services/storage.service';
import { LOCAL_STORAGE_KEYS } from 'src/app/shared/constants/auth';
import { AccountService } from '../services/account.service';
import { sameSession, TokenService } from '../services/token.service';
import { environment } from 'src/environments/environment';


export const jwtInterceptor: HttpInterceptorFn = (request: HttpRequest<unknown>, next: HttpHandlerFn): Observable<HttpEvent<any>> => {
  const accountService = inject(AccountService);
  const storageService = inject(StorageService);
  const tokenService = inject(TokenService);

  // Only attach credentials to requests aimed at our own API. Without this
  // check the bearer token would be sent to any host reached via HttpClient.
  const isApiRequest = request.url.startsWith(environment.apiUrl);

  // Pre-authentication endpoints. A 401 from these means "bad credentials / wrong
  // MFA code / admin blocked" — NOT "session expired", so we must not attempt a
  // silent token refresh + retry (that would swallow the error and force a logout
  // redirect, breaking the MFA and Google flows). Let their 401 reach the caller.
  const isAuthEndpoint = [
    'account/login',
    'account/mfa/',
    'account/google-login',
    'account/register',
    'account/forgot-password',
    'account/reset-password',
    'account/refresh-token',
    'account/logout',
  ].some((path) => request.url.includes(path));

  const token = storageService.get<string>(LOCAL_STORAGE_KEYS.AUTH_TOKEN);

  if (token && isApiRequest) {
    request = request.clone({
      setHeaders: {
        Authorization: `Bearer ${token}`
      }
    });
  }

  return next(request).pipe(
    catchError((error: any) => {
      if (error.status === 401 && token && isApiRequest && !isAuthEndpoint) {
        const stored = () => storageService.get<string>(LOCAL_STORAGE_KEYS.AUTH_TOKEN);
        const current = stored();
        if (!sameSession(token,current)) return throwError(() => error);

        // A late 401 may arrive after a sibling request has already rotated the token.
        const refreshed = current && current!==token ? of(current) :
          tokenService.refresh(() => accountService.refreshToken().pipe(
            map(candidate => {
              if (!sameSession(token,candidate) || stored()!==token) throw error;
              if (!storageService.set(LOCAL_STORAGE_KEYS.AUTH_TOKEN,candidate)) throw error;
              return candidate;
            }),
            catchError(refreshError => {
              if (stored()===token) accountService.logout();
              return throwError(() => refreshError);
            })
          ));

        // Keep retry errors (especially a conflict or ambiguous write) with
        // the original caller. They do not indicate that refresh failed.
        return refreshed.pipe(
          switchMap(candidate => sameSession(token,candidate) && stored()===candidate
            ? next(request.clone({setHeaders:{Authorization:`Bearer ${candidate}`}})).pipe(
                catchError(retryError => {
                  // A rejected replacement bearer ends this session only. Business
                  // failures and a newer login must not trigger a second refresh.
                  if (retryError.status === 401 && stored() === candidate) accountService.logout();
                  return throwError(() => retryError);
                }))
            : throwError(() => error))
        );
      }
      if (error.status === 404) {
        console.warn('Resource not found:', error.url);
      }

      return throwError(() => error);
    })
  );
};
