import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { timeout } from 'rxjs';
import { environment } from 'src/environments/environment';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';
import type { IAddress } from 'src/app/shared/models/address';
import type { SavedAddress } from 'src/app/shared/models/saved-address';

@Injectable({ providedIn: 'root' })
export class AddressBookService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiUrl + 'account/addresses';

  private options() {
    return { context: new HttpContext().set(HANDLE_ERROR_LOCALLY, true) };
  }

  list() {
    return this.http.get<SavedAddress[]>(this.url, this.options()).pipe(timeout(15000));
  }

  create(requestId: string, address: IAddress, label: string | null) {
    return this.http.post<SavedAddress>(this.url, { requestId, address, label }, this.options()).pipe(timeout(15000));
  }

  update(current: SavedAddress, address: IAddress, label: string | null) {
    return this.http.put<SavedAddress>(`${this.url}/${current.id}`,
      { revision: current.revision, address, label }, this.options()).pipe(timeout(15000));
  }

  defaults(current: SavedAddress, flags: { shipping?: boolean; billing?: boolean }) {
    return this.http.put<SavedAddress>(`${this.url}/${current.id}/defaults`,
      { revision: current.revision, ...flags }, this.options()).pipe(timeout(15000));
  }

  remove(current: SavedAddress) {
    return this.http.delete<void>(`${this.url}/${current.id}`, {
      ...this.options(), params: { revision: current.revision },
    }).pipe(timeout(15000));
  }
}
