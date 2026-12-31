import { TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { AboutComponent } from './about.component';

describe('AboutComponent after-sales showcase', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [AboutComponent, MatIconTestingModule] });
  });

  it('links each card to a distinct chapter of the overview guide', () => {
    const fixture = TestBed.createComponent(AboutComponent);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const guide = page.querySelector<HTMLAnchorElement>('.lili-intro a[href*="/0074_"]')!;
    const chapters = [...page.querySelectorAll<HTMLAnchorElement>('.after-sales article a')];

    expect(chapters).toHaveLength(6);
    expect(new Set(chapters.map(a => a.hash)).size).toBe(6);
    for (const chapter of chapters) {
      expect(chapter.href.startsWith(guide.href + '#')).toBe(true);
      expect(chapter.relList.contains('noopener')).toBe(true);
    }
    expect(page.querySelectorAll('.about-badge')).toHaveLength(1);
    expect(page.querySelector('.validation')?.textContent).toContain('Commercial activation pending');
  });

  it('opens the lazy workflow from its shortcut and moves focus to the panel header', async () => {
    const fixture = TestBed.createComponent(AboutComponent);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const panel = page.querySelector('#after-sales-panel')!;
    expect(panel.querySelector('app-after-sales-details')).toBeNull();

    page.querySelector<HTMLButtonElement>('.after-sales button')!.click();
    await fixture.whenStable();

    const header = panel.querySelector('mat-expansion-panel-header');
    expect(header?.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(header);
    expect(panel.querySelectorAll('figure li')).toHaveLength(3);
    expect(panel.querySelector('a')?.href).toBe(page.querySelector<HTMLAnchorElement>('.lili-intro a[href*="/0074_"]')?.href);
  });
});
