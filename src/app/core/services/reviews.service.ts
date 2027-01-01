import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from 'src/environments/environment';
import { HANDLE_ERROR_LOCALLY } from '../interceptors/local-error-handling';

export interface ReviewText { revision:number; title:string|null; body:string|null; language:string; rating:number }
export interface ReviewCard { id:string; text:ReviewText; publishedAt:string; verified:boolean }
export interface ReviewPage {
  enabled:boolean; total:number; verified:number; average:number|null; distribution:number[];
  filtered:number; items:ReviewCard[];
}
interface OwnReview { id:string; version:number; text:ReviewText; decision:string; reason:string|null; hidden:boolean }
export interface Eligibility { enabled:boolean; unresolved?:boolean; canWrite:boolean; canAppeal:boolean; mine:OwnReview|null }
export interface QueueItem extends Omit<OwnReview,'reason'> {
  productId:number; published:ReviewText|null; verified:boolean; held:boolean; reported:{text:ReviewText;reason:string}|null;
  history:{version:number; revision:number; action:string; reason:string|null; at:string}[];
}
export interface ReviewQueue { enabled:boolean; total:number; items:QueueItem[] }
export const concerns = ['Spam','Privacy','Abuse','OffTopic','Fraud'];

export function reviewFailure(error:{status:number; error?:{code?:string}}): string {
  if (error.status === 503 && error.error?.code === 'review_unresolved') return 'Unresolved';
  if (error.status === 429) return 'Limit';
  if (error.status === 409) return error.error?.code === 'review_proof' ? 'Proof' : 'Conflict';
  return [400,413,422].includes(error.status) ? 'Invalid' : 'Error';
}

@Injectable({providedIn:'root'})
export class ReviewsService {
  private readonly http = inject(HttpClient);
  private readonly api = environment.apiUrl;
  private get context() { return new HttpContext().set(HANDLE_ERROR_LOCALLY,true); }

  page(product:number,page:number,sort:string,rating:number) {
    return this.http.get<ReviewPage>(this.api+'products/'+product+'/reviews',
      {context:this.context,params:{page,sort,...(rating ? {rating} : {})}});
  }
  eligibility(product:number) {
    return this.http.get<Eligibility>(this.api+'products/'+product+'/review-eligibility',{context:this.context});
  }
  save(product:number, mine:OwnReview|null, text:Omit<ReviewText,'revision'>) {
    const body = {...text,commandId:crypto.randomUUID(),version:mine?.version ?? 0};
    return mine ? this.http.put(this.api+'reviews/'+mine.id,body,{context:this.context}) :
      this.http.post(this.api+'products/'+product+'/reviews',body,{context:this.context});
  }
  appeal(mine:OwnReview) {
    return this.http.post(this.api+'reviews/'+mine.id+'/appeals',
      {commandId:crypto.randomUUID(),version:mine.version},{context:this.context});
  }
  report(card:ReviewCard, reason:string) {
    return this.http.post(this.api+'reviews/'+card.id+'/reports',
      {commandId:crypto.randomUUID(),revision:card.text.revision,reason},{context:this.context});
  }
  queue(filter:string,page:number) {
    return this.http.get<ReviewQueue>(this.api+'operations/reviews',{context:this.context, params:{filter,page}});
  }
  decide(item:QueueItem,action:string,reason:string) {
    const revision = action==='Dismiss' ? item.reported?.text.revision :
      ['Hide','Restore'].includes(action) ? item.published?.revision : item.text.revision;
    return this.http.post(this.api+'operations/reviews/'+item.id+'/decisions',
      {commandId:crypto.randomUUID(),version:item.version,revision,action,reason},{context:this.context});
  }
}
