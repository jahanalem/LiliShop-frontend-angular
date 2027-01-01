import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from 'src/environments/environment';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';

export type RelationKind = 'Similar' | 'Complementary';
export interface RelatedOffer {
  id:number; name:string; pictureUrl:string; picturePublicId:string|null;
  price:number; previousPrice:number|null; from:boolean; currency:string;
}
export interface Shelves { similar:RelatedOffer[]; complementary:RelatedOffer[] }
export interface Target { id:number; name:string; active:boolean; available:boolean }
export interface LinkRow { target:Target; kind:RelationKind; position:number }
export interface RelationSet { sourceProductId:number; revision:number; items:LinkRow[] }

@Injectable({providedIn:'root'})
export class ProductRelationsService {
  private readonly http = inject(HttpClient);
  private path(id:number) { return environment.apiUrl+'products/'+id+'/'; }
  private get context() { return new HttpContext().set(HANDLE_ERROR_LOCALLY,true); }

  shelves(id:number) { return this.http.get<Shelves>(this.path(id)+'related',{context:this.context}); }
  get(id:number) { return this.http.get<RelationSet>(this.path(id)+'relations',{context:this.context}); }
  search(id:number,q:string) {
    return this.http.get<Target[]>(this.path(id)+'relations/search',{params:{q},context:this.context});
  }
  save(sourceProductId:number,revision:number,rows:LinkRow[]) {
    const items = rows.map(({target,kind},position) => ({targetProductId:target.id,kind,position}));
    return this.http.put<RelationSet>(this.path(sourceProductId)+'relations',
      {sourceProductId,revision,items},{context:this.context});
  }
}
