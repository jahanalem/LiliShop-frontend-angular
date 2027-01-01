import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams, HttpResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, defer, EMPTY, filter, fromEvent, map, merge, Observable, of, ReplaySubject, tap, throwError, timeout } from 'rxjs';
import { sameSession } from './token.service';
import { sanitizeRegisteredCheckouts } from './checkout-recovery';
import { Router } from '@angular/router';
import { IAddress } from 'src/app/shared/models/address';
import { IUser } from 'src/app/shared/models/user';
import { IAuthenticatorSetup, IEnableAuthenticatorResult } from 'src/app/shared/models/mfa';
import { environment } from 'src/environments/environment';
import { StorageService } from './storage.service';
import { LanguageService } from './language.service';
import { LOCAL_STORAGE_KEYS } from 'src/app/shared/constants/auth';
import { UserQueryParams } from 'src/app/shared/models/userQueryParams';
import { IAdminAreaUser } from 'src/app/shared/models/adminAreaUser';
import { PaginationWithData, UserPagination } from 'src/app/shared/models/pagination';
import { IForgotPasswordResponse } from 'src/app/shared/models/forgotPasswordResponse';

@Injectable({
  providedIn: 'root'
})
export class AccountService {
  private http = inject(HttpClient);
  private router = inject(Router);
  private storageService = inject(StorageService);
  private languageService = inject(LanguageService);

  private readonly baseUrl = environment.apiUrl;
  private currentUserSource = new ReplaySubject<IUser | null>(1);
  private activeToken: string | null = null;
  private generation = 0;
  public currentUser$ = this.currentUserSource.asObservable();
  userQueryParams: UserQueryParams = new UserQueryParams();
  pagination = new PaginationWithData<IAdminAreaUser>();

  constructor() {
    sanitizeRegisteredCheckouts();
    // A login, logout or clear in another tab changes the shared bearer token.
    // Immediately invalidate private views without revoking that tab's session.
    fromEvent<StorageEvent>(window,'storage').pipe(takeUntilDestroyed()).subscribe(event=>{
      if (event.storageArea && event.storageArea !== window.localStorage) return;
      // Older open tabs may still write full v1 records after this tab started.
      // Read the latest value from storage, never the event's stale payload.
      if (event.key?.startsWith('lilishop.checkout.v1:')) {
        if (event.newValue !== null) sanitizeRegisteredCheckouts();
        return;
      }
      if (event.key !== null && event.key !== LOCAL_STORAGE_KEYS.AUTH_TOKEN) return;
      sanitizeRegisteredCheckouts();
      let previous: string | null = null;
      try { previous = JSON.parse(event.oldValue ?? 'null'); } catch { /* fail closed */ }
      if (!sameSession(previous, this.storedToken()) || (this.activeToken && !this.isSessionCurrent())) {
        this.invalidateUser();
      }
    });
    // Frozen pages can miss a storage event. Never adopt another tab's credentials.
    merge(fromEvent(window, 'pageshow'), fromEvent(window, 'focus'), fromEvent(document, 'visibilitychange'))
      .pipe(takeUntilDestroyed()).subscribe(() => {
        if (this.activeToken && !this.isSessionCurrent()) {
          sanitizeRegisteredCheckouts();
          this.invalidateUser();
        }
      });
  }

  private storedToken() {
    const token = this.storageService.get<string>(LOCAL_STORAGE_KEYS.AUTH_TOKEN);
    return typeof token === 'string' && token ? token : null;
  }

  // A negative guard for callbacks that can run before the browser delivers a storage event.
  isSessionCurrent(): boolean {
    return sameSession(this.activeToken, this.storedToken());
  }

  private sameLifetime(token: string | null, generation: number): boolean {
    const current = this.storedToken();
    return this.generation === generation && (token === current || sameSession(token, current));
  }

  private invalidateUser() {
    this.generation++;
    this.activeToken = null;
    this.pagination = new PaginationWithData<IAdminAreaUser>();
    this.userQueryParams = new UserQueryParams();
    this.currentUserSource.next(null);
  }

  setUserQueryParams(params: UserQueryParams): void {
    this.userQueryParams = params;
  }

  getUserQueryParams(): UserQueryParams {
    return this.userQueryParams;
  }

  resetUserQueryParams() {
    this.userQueryParams = {} as UserQueryParams;
    return this.userQueryParams;
  }
  /**
  * Loads the current user based on the provided token and updates the user state.
  *
  * If the token is null, the current user state is set to null and an Observable
  * of null is returned. Otherwise, it sends a GET request to the server to fetch
  * the current user and updates the user state.
  *
  * @param {string | null} token - The authentication token.
  * @returns {Observable<IUser | null>} An Observable of the user object or null.
  */
  loadCurrentUser(token: string | null): Observable<IUser | null> {
    // If token is null, reset the current user state and return null.
    if (!token) {
      this.resetCurrentUserState();
      return of(null);
    }

    // Set up the Authorization header with the token.
    const generation = this.generation;
    const headers = new HttpHeaders().set('Authorization', `Bearer ${token}`);

    // Make the HTTP request to fetch the current user.
    return this.http.get<IUser>(`${this.baseUrl}account/currentuser`, { headers }).pipe(
      map((user: IUser) => {
        if (!this.sameLifetime(token, generation)) return null;
        if (!this.isAuthenticatedUser(user)) {
          this.logout();
          return null;
        }
        this.updateCurrentUserState(user);
        return user;
      }),
      catchError(() => {
        if (this.sameLifetime(token, generation)) this.logout();
        return of(null);
      })
    );
  }

  getUser(id: number): Observable<IAdminAreaUser> {
    return this.http.get<IAdminAreaUser>(`${this.baseUrl}account/user/${id}`);
  }

  getCurrentUser() {
    const token = this.storedToken();
    const generation = this.generation;
    return this.http.get<IUser>(`${this.baseUrl}account/currentuser`).pipe(
      filter(() => !!token && this.sameLifetime(token, generation) && this.isSessionCurrent()),
      tap(user => this.currentUserSource.next(user))
    );
  }

  getUsers(): Observable<UserPagination | null> {
    const generation = this.generation;
    const token = this.storageService.get<string>(LOCAL_STORAGE_KEYS.AUTH_TOKEN);
    if (!token) {
      return of(null);
    }

    let params = new HttpParams();

    const paramMappings: [keyof UserQueryParams, string][] = [
      ['pageNumber', 'pageIndex'],
      ['pageSize', 'pageSize'],
      ['sort', 'sort'],
      ['sortDirection', 'sortDirection'],
      ['search', 'search']
    ];
    paramMappings.forEach(([key, paramName]) => {
      const value = this.userQueryParams[key];
      if (value !== undefined && value !== 0 && value !== '') {
        params = params.append(paramName, value.toString());
      }
    });

    const headers = new HttpHeaders().set('Authorization', `Bearer ${token}`);

    return this.http.get<UserPagination>(`${this.baseUrl}account/users`, { headers, observe: 'response', params }).pipe(
      filter(() => this.sameLifetime(token, generation)),
      map(response => response.body as UserPagination),
      tap(pagination => this.pagination = pagination),
      catchError((error: HttpErrorResponse) => {
        return throwError(() => error);
      })
    );
  }

/**
 * Attempts to authenticate a user with their login credentials.
 *
 * A successful response does not always mean the user is fully authenticated.
 * For administrators, the backend may require an additional MFA step before
 * issuing a token.
 *
 * Only responses containing a real JWT token establish an authenticated session.
 * Pending MFA responses are returned to the caller unchanged so the UI can
 * continue the MFA flow.
 *
 * @param values The user's login credentials.
 * @returns The server's login response.
 */
  login(values: any): Observable<IUser> {
    const token = this.storedToken(), generation = this.generation;
    return this.http.post<IUser>(`${this.baseUrl}account/login`, values).pipe(
      filter(() => this.sameLifetime(token, generation)),
      tap((user: IUser) => {
        // Only establish a session for a fully authenticated response. When the backend requires an
        // additional factor (admin MFA) it returns 200 with an EMPTY token plus a requiresTwoFactor* flag;
        // that is NOT an authenticated state and must not persist a (blank) token.
        if (this.isAuthenticatedUser(user)) {
          this.updateCurrentUserState(user);
        }
      })
    );
  }

  /**
   * True only for a fully authenticated login response (real token, no pending MFA step).
   * Returns a plain boolean (not a type predicate) so it never narrows an IUser argument to `never`.
   */
  isAuthenticatedUser(user: IUser | null | undefined): boolean {
    return !!user && !!user.token && !user.requiresTwoFactorSetup && !user.requiresTwoFactorCode;
  }

  /**
   * Begins authenticator (TOTP) enrolment. Credentials are re-verified server-side because an admin
   * being forced to enrol does not yet hold a token.
   */
  getAuthenticatorSetup(email: string, password: string): Observable<IAuthenticatorSetup> {
    return this.http.post<IAuthenticatorSetup>(`${this.baseUrl}account/mfa/setup`, { email, password });
  }

  /** Completes enrolment: verifies the first code, enables MFA, and returns one-time recovery codes. */
  enableAuthenticator(email: string, password: string, code: string): Observable<IEnableAuthenticatorResult> {
    return this.http.post<IEnableAuthenticatorResult>(`${this.baseUrl}account/mfa/enable`, { email, password, code });
  }

  /**
   * Self-service MFA reset for the signed-in administrator. The password re-confirms identity;
   * the backend invalidates the authenticator secret and recovery codes and ends every session,
   * so the caller must expect to be signed out after a successful reset.
   */
  resetAuthenticator(password: string): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.baseUrl}account/mfa/reset`, { password });
  }

  /** Break-glass MFA reset of another user's account (SuperAdmin only, enforced server-side). */
  resetAuthenticatorForUser(userId: number): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}account/user/${userId}/mfa/reset`, {});
  }

  isLoggedIn(): boolean {
    const token = this.storageService.get<string>(LOCAL_STORAGE_KEYS.AUTH_TOKEN);
    return !!token;
  }

  /**
   * Registers a new user by sending their registration details to the server.
   *
   * This method sends a POST request to the server with the provided user registration details.
   * It returns an Observable containing the full HttpResponse, which includes both the
   * response body and the response metadata. Upon successful registration, the method
   * extracts the user data from the response body and updates the current user state.
   * This is typically used for actions like updating the user context in the application
   * or storing the user's credentials for future requests.
   *
   * @param {any} values - The user's registration details, typically including fields like
   *                       email, password, and any other necessary registration information.
   * @returns {Observable<HttpResponse<IUser>>} An Observable emitting the full HttpResponse
   *                                            from the registration request. The response body
   *                                            contains the registered IUser object.
   */
  register(values: any): Observable<HttpResponse<IUser>> {
    const token = this.storedToken(), generation = this.generation;
    return this.http.post<IUser>(`${this.baseUrl}account/register`, values, { observe: 'response' }).pipe(
      filter(() => this.sameLifetime(token, generation)),
      tap(response => {
        const user = response.body;
        if (user) {
          this.updateCurrentUserState(user);
        }
      })
    );
  }

  /**
   * Logs out the current user.
   *
   * Deletes the user's authentication token from local storage, resets the
   * current user state to null, and navigates to the login page.
   */
  logout(): void {
    // Subscribe with the current bearer, then clear locally without waiting for
    // the network. A late server response must never log out a later principal.
    const current = !this.activeToken || this.isSessionCurrent();
    try {
      if (current) {
        this.http.post(`${this.baseUrl}account/logout`, {}).subscribe({ error: () => {} });
      }
    } finally {
      if (current) this.resetCurrentUserState();
      else {
        sanitizeRegisteredCheckouts();
        this.invalidateUser();
      }
      void this.router.navigateByUrl('/account/login');
    }
  }

  logoutFromAllDevices(): Observable<unknown> {
    const token = this.storedToken(), generation = this.generation;
    return new Observable(subscriber => {
      if (!this.sameLifetime(token, generation) || !this.isSessionCurrent()) return subscriber.complete();
      // The navbar reports the result of server revocation. Never let a late
      // response clear a newer login, even if it is the very same account.
      const request = this.http.post(`${this.baseUrl}account/logout-from-all-devices`, {}).pipe(
        timeout(15000),
        filter(() => this.sameLifetime(null, generation + 1)),
        catchError(error => {
          if (!this.sameLifetime(null, generation + 1)) return EMPTY;
          void this.router.navigateByUrl('/account/login');
          return throwError(() => error);
        })
      ).subscribe(subscriber);
      this.resetCurrentUserState();
      return request;
    });
  }

  refreshToken(): Observable<string> {
    return this.http.post<{ accessToken: string }>(`${this.baseUrl}account/refresh-token`, {}).pipe(
      map((response) => response.accessToken),
      catchError((error) => {
        return throwError(() => error);
      })
    );
  }

  /**
 * Checks if the given email already exists in the system.
 *
 * Sends a GET request to the server to check if the email exists.
 *
 * @param {string} email - The email address to check.
 * @returns {Observable<boolean>} An Observable indicating whether the email exists.
 */
  checkEmailExists(email: string): Observable<boolean> {
    const params = new HttpParams().set('email', email);
    return this.http.get<boolean>(`${this.baseUrl}account/emailexists`, { params });
  }

  /**
   * Fetches the user's address from the server.
   *
   * Sends a GET request to the server to retrieve the user's address.
   *
   * @returns {Observable<IAddress>} An Observable of the user's address.
   */
  getUserAddress(): Observable<IAddress> {
    return this.checkoutAddress();
  }

  /**
   * Updates the user's address in the system.
   *
   * Sends a PUT request to the server to update the user's address.
   *
   * @param {IAddress} address - The new address details.
   * @returns {Observable<IAddress>} An Observable of the updated address.
   */
  updateAddress(address: IAddress): Observable<IAddress> {
    return this.checkoutAddress(address);
  }

  private checkoutAddress(address?: IAddress): Observable<IAddress> {
    const url = `${this.baseUrl}account/address`;
    const generation = this.generation;
    const current = () => generation === this.generation && this.isSessionCurrent();
    return defer(() => {
      if (!current()) return EMPTY;
      return (address ? this.http.put<IAddress>(url, address) : this.http.get<IAddress>(url)).pipe(filter(current));
    });
  }

  /**
   * Updates the current user state and stores the user's token in local storage.
   *
   * @param {IUser} user - The authenticated user object.
   */
  public updateCurrentUserState(user: IUser): void {
    sanitizeRegisteredCheckouts();
    if (!this.isAuthenticatedUser(user) || !this.storageService.set(LOCAL_STORAGE_KEYS.AUTH_TOKEN, user.token)) {
      this.resetCurrentUserState();
      return;
    }
    if (this.activeToken && !sameSession(this.activeToken, user.token)) this.invalidateUser();
    this.activeToken = user.token;
    this.currentUserSource.next(user);

    // Fresh device, signed-in user with a stored language preference: apply it (an explicit
    // local choice on this device always wins — the language service enforces that).
    this.languageService.applyProfileLanguage(user.preferredLanguageCode);
  }

  /**
   * Resets the current user state to null.
   */
  private resetCurrentUserState(): void {
    sanitizeRegisteredCheckouts();
    this.storageService.delete(LOCAL_STORAGE_KEYS.AUTH_TOKEN);
    this.invalidateUser();
  }

  delete(userId: number): Observable<void> {
    const url = `${this.baseUrl}account/delete/${userId}`;
    return this.http.delete<void>(url)
      .pipe(catchError(error => {
        console.error(error);
        return throwError(() => error);
      }));
  }

  updateUser(userId: number, updatingUser: IAdminAreaUser): Observable<IAdminAreaUser> {
    const url = `${this.baseUrl}account/update-user/${userId}`;
    return this.http.put<IAdminAreaUser>(url, updatingUser).pipe(catchError(error => {
      console.error(error);
      return throwError(() => error);
    }));;
  }

  forgotPassword(email: string): Observable<IForgotPasswordResponse> {
    return this.http.post<IForgotPasswordResponse>(`${this.baseUrl}account/forgot-password/`, { email });
  }

  resetPassword(token: string, date: string, email: string, newPassword: string) {
    return this.http.post(`${this.baseUrl}account/reset-password/`, { token, date, email, newPassword });
  }

  LoginWithGoogle(credentials: string): Observable<IUser> {
    const token = this.storedToken(), generation = this.generation;
    const headers = new HttpHeaders({ 'Content-Type': 'application/json' });
    const body = { token: credentials };
    return this.http.post<IUser>(this.baseUrl + "account/google-login", JSON.stringify(body), { headers: headers })
      .pipe(filter(() => this.sameLifetime(token, generation)));
  }
}
