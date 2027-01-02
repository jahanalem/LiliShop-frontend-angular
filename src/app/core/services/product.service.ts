import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';
import { LanguageService } from './language.service';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, of, tap, throwError } from 'rxjs';
import { IBrand } from 'src/app/shared/models/brand';
import { ProductPagination } from 'src/app/shared/models/pagination';
import { IProduct, IProductAdmin } from 'src/app/shared/models/product';
import { ProductQueryParams } from 'src/app/shared/models/productQueryParams';
import { IProductType } from 'src/app/shared/models/productType';
import { environment } from 'src/environments/environment';
import { IProductTranslation } from 'src/app/shared/models/localization';
import { IPhotoAttributeValueOption, IProductPhoto } from 'src/app/shared/models/productPhoto';

@Injectable({
  providedIn: 'root'
})
export class ProductService {
  private http = inject(HttpClient);

  baseUrl: string = environment.apiUrl;

  brands: IBrand[]              = [];
  types : IProductType[]        = [];

  private readonly language = inject(LanguageService);
  private productCache = new Map<string, { results: ProductPagination; timestamp: number }>();
  private shopParams = new ProductQueryParams();

  setShopParams(params: ProductQueryParams): void {
    this.shopParams = params;
  }

  getShopParams(): ProductQueryParams {
    return this.shopParams;
  }

  getProduct(productId: number): Observable<IProduct> {
    return this.http.get<IProduct>(`${this.baseUrl}products/${productId}`);
  }

  /** All translation rows (every culture) of one product — admin editor only. */
  getProductTranslations(productId: number): Observable<IProductTranslation[]> {
    return this.http.get<IProductTranslation[]>(`${this.baseUrl}products/${productId}/translations`);
  }

  getProducts(): Observable<ProductPagination> {
    const params = this.productParams(this.shopParams, true);
    const url = this.baseUrl + 'products';
    const useCache = environment.useCache;
    if (!useCache) this.clearProductCache();

    // Key the actual wire request. Repeated attrValues entries retain their boundaries.
    const key = JSON.stringify([url, this.language.currentCode(), params.toString()]);
    const cache = this.productCache;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.timestamp < 60_000) {
      return of(cached.results);
    }

    return this.http.get<ProductPagination>(url, {
      params, context: new HttpContext().set(HANDLE_ERROR_LOCALLY, true)
    }).pipe(tap(results => {
      if (useCache) cache.set(key, { results, timestamp: Date.now() });
    }));
  }

  getManagementProducts(query: ProductQueryParams, isActive?: boolean): Observable<ProductPagination> {
    // Always use the authorized read. Never persist an administrative page in the public cache.
    return this.http.get<ProductPagination>(this.baseUrl + 'products/management', {
      params: this.productParams(query, isActive)
    });
  }

  private productParams(query: ProductQueryParams, isActive?: boolean): HttpParams {
    let params = new HttpParams();
    if (isActive !== undefined) params = params.set('isActive', isActive);
    if (query.brandId) params = params.set('brandId', query.brandId);
    if (query.typeId) params = params.set('typeId', query.typeId);
    if (query.sort) params = params.set('sort', query.sort);
    if (query.sortDirection) params = params.set('sortDirection', query.sortDirection);
    if (query.sale) params = params.set('sale', query.sale);
    const search = query.search?.trim();
    if (search) params = params.set('search', search);
    for (const group of query.attrValues ?? []) {
      if (group) params = params.append('attrValues', group);
    }
    return params.set('pageIndex', query.pageNumber).set('pageSize', query.pageSize);
  }

  updateProduct(product: IProductAdmin): Observable<IProduct> {
    return this.http.put<IProduct>(`${this.baseUrl}products/update/${product.id}`, product)
      .pipe(tap(() => this.clearProductCache()));
  }

  createProduct(product: IProductAdmin): Observable<IProduct> {
    return this.http.post<IProduct>(`${this.baseUrl}products/create/`, product)
      .pipe(tap(() => this.clearProductCache()));
  }

  deleteProduct(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}products/delete/${id}`)
      .pipe(tap(() => this.clearProductCache()), catchError(error => {
        console.error(error);
        return throwError(() => error);
      }));
  }

  getProductIdByDiscountId(discountId: number): Observable<number>{
    return this.http.get<number>(`${this.baseUrl}products/productId/${discountId}`);
  }

  getBrands(isActive: boolean | null = null): Observable<IBrand[]> {
    return this.fetchData(this.brands, 'products/brands', isActive);
  }

  getTypes(isActive: boolean | null = null): Observable<IProductType[]> {
    return this.fetchData(this.types, 'products/types', isActive);
  }

  setMainPhoto(photoId: number) {
    return this.http.put(this.baseUrl + 'products/set-main-photo/' + photoId, {});
  }

  deletePhoto(photoId: number) {
    return this.http.delete(`${this.baseUrl}products/delete-photo/${photoId}`);
  }

  /** Attribute values assignable to this product's photos (values used by its variants), localized. */
  getAssignablePhotoAttributeValues(productId: number): Observable<IPhotoAttributeValueOption[]> {
    return this.http.get<IPhotoAttributeValueOption[]>(`${this.baseUrl}products/${productId}/photo-attribute-values`);
  }

  /** Replaces a photo's attribute-value tags with the given set (add + remove in one call). */
  setPhotoAttributeValues(productId: number, photoId: number, attributeValueIds: number[]): Observable<IProductPhoto> {
    return this.http.put<IProductPhoto>(
      `${this.baseUrl}products/${productId}/photos/${photoId}/attribute-values`,
      { attributeValueIds });
  }

  clearProductCache(): void {
    // In-flight reads may finish later. They can only write to the previous map.
    this.productCache = new Map();
  }

  private fetchData<T>(cache: T[], endpoint: string, isActive: boolean | null = null): Observable<T[]> {
    if (cache.length > 0) {
      return of(cache);
    }

    const params = isActive !== null ? new HttpParams().append("isActive", isActive.toString()) : new HttpParams();

    return this.http.get<T[]>(this.baseUrl + endpoint, { params }).pipe(
      tap(response => { cache = response; })
    );
  }
}
