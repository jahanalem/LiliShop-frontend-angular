import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { environment } from 'src/environments/environment';
import { ProductQueryParams } from 'src/app/shared/models/productQueryParams';
import { languageInterceptor } from '../interceptors/language.interceptor';
import { LanguageService } from './language.service';
import { ProductService } from './product.service';

describe('Storefront product requests', () => {
  const cacheSetting = environment.useCache;
  const url = environment.apiUrl + 'products';
  const page = { pageIndex: 1, pageSize: 10, count: 0, data: [] };
  const culture = signal('en');
  let service: ProductService;
  let http: HttpTestingController;

  beforeEach(() => {
    culture.set('en');
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([languageInterceptor])), provideHttpClientTesting(),
        { provide: LanguageService, useValue: { currentCode: culture } }
      ]
    });
    service = TestBed.inject(ProductService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    environment.useCache = cacheSetting;
    vi.restoreAllMocks();
    http.verify();
  });

  function publicRead() {
    service.getProducts().subscribe();
    const read = http.expectOne(req => req.url === url);
    expect(read.request.params.get('isActive')).toBe('true');
    expect(read.request.headers.get('Accept-Language')).toBe(culture());
    read.flush(page);
    return read.request.params;
  }

  it('sends one-based pages and preserves the raw SKU and repeated groups', () => {
    environment.useCache = false;
    const params = Object.assign(new ProductQueryParams(), {
      search: '  i-00.07/A+1  ', attrValues: ['201,202', '101'], brandId: 3, typeId: 4,
      sort: 'priceDesc', sale: 'sale', pageNumber: 3, pageSize: 25
    });
    service.setShopParams(params);
    const request = publicRead();
    expect(request.get('search')).toBe('i-00.07/A+1');
    expect(request.getAll('attrValues')).toEqual(['201,202', '101']);
    expect(request.get('pageIndex')).toBe('3');
    expect(request.get('pageSize')).toBe('25');
    expect(request.get('brandId')).toBe('3');
    expect(request.get('typeId')).toBe('4');
    expect(request.get('sale')).toBe('sale');
    expect(request.get('sort')).toBe('priceDesc');
    publicRead();
    params.search = '   ';
    expect(publicRead().has('search')).toBe(false);
  });

  it('isolates cached pages by culture, facet boundaries, search, paging and order', async () => {
    environment.useCache = true;
    const criteria = service.getShopParams();
    criteria.attrValues = ['1,2', '3'];
    criteria.search = 'Hemd';
    publicRead();
    expect(await firstValueFrom(service.getProducts())).toEqual(page);
    http.expectNone(req => req.url === url);
    culture.set('de');
    publicRead();
    criteria.attrValues = ['1', '2,3'];
    publicRead();
    criteria.search = 'پیراهن مشکی';
    expect(publicRead().get('search')).toBe('پیراهن مشکی');
    criteria.pageNumber = 2;
    publicRead();
    criteria.sort = 'name';
    publicRead();
    criteria.sortDirection = 'asc';
    publicRead();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
    publicRead();
    service.clearProductCache();
    publicRead();
    environment.useCache = false;
    publicRead();
    environment.useCache = true;
    publicRead();
  });

  it('never restores an invalidated in-flight result', () => {
    environment.useCache = true;
    service.getProducts().subscribe();
    const pending = http.expectOne(req => req.url === url);
    service.clearProductCache();
    pending.flush(page);
    publicRead();
  });

  it('keeps management state and each visibility argument outside the storefront cache', async () => {
    environment.useCache = true;
    const shop = service.getShopParams();
    shop.search = 'shirt';
    publicRead();
    const admin = Object.assign(new ProductQueryParams(), { search: 'archived' });
    for (const active of [undefined, false, true]) {
      service.getManagementProducts(admin, active).subscribe();
      const request = http.expectOne(req => req.url === url + '/management');
      expect(request.request.params.get('isActive')).toBe(active?.toString() ?? null);
      expect(request.request.params.get('search')).toBe('archived');
      request.flush({ ...page, count: 1, data: [{ id: 2, isActive: false }] });
    }
    expect(service.getShopParams().search).toBe('shirt');
    expect(await firstValueFrom(service.getProducts())).toEqual(page);
  });
});
