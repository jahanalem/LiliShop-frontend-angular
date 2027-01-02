import { signal } from '@angular/core';
import { LanguageService } from 'src/app/core/services/language.service';
import { TranslationService } from 'src/app/core/i18n/translation.service';
import { TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { AboutComponent } from './about.component';

describe('AboutComponent package showcases', () => {
  const culture = signal('en');
  const direction = signal('ltr');
  const dictionary = signal<Record<string, string>>({});

  beforeEach(() => {
    culture.set('en');
    direction.set('ltr');
    dictionary.set({});
    TestBed.configureTestingModule({
      imports: [AboutComponent, MatIconTestingModule],
      providers: [
        { provide: LanguageService, useValue: { currentCode: culture, currentDirection: direction } },
        { provide: TranslationService, useValue: { translate: (key: string) => dictionary()[key] ?? key } },
      ],
    });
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

  it('presents the shopping chapters and keeps the release limits visible before translations load', () => {
    const fixture = TestBed.createComponent(AboutComponent);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const section = page.querySelector<HTMLElement>('.shopping')!;
    const guide = page.querySelector<HTMLAnchorElement>('.lili-intro a[href*="/0075_"]')!;
    const links = [...section.querySelectorAll<HTMLAnchorElement>('article h4 a')];
    expect(links).toHaveLength(6);
    expect(new Set(links.map(a => a.hash)).size).toBe(6);
    for (const link of links) {
      expect(link.href.startsWith(guide.href + '#')).toBe(true);
      expect(link.relList.contains('noopener')).toBe(true);
      expect(link.hreflang).toBe('en');
    }
    expect(section.textContent).toContain('commercial activation are pending');
    expect(section.textContent).toContain('Apple Pay');
    expect(section.textContent).not.toContain('About.Shopping.');
  });

  it.each([['de', 'ltr', 'Einkauf'], ['fa', 'rtl', 'خرید'], ['ar', 'rtl', 'التسوق']])(
    'reacts to %s editorial changes without reversing the English sections', (code, dir, title) => {
      const fixture = TestBed.createComponent(AboutComponent);
      fixture.detectChanges();
      culture.set(code);
      direction.set(dir);
      dictionary.set({ 'About.Shopping.Title': title });
      fixture.detectChanges();
      const page: HTMLElement = fixture.nativeElement;
      const section = page.querySelector<HTMLElement>('.shopping')!;
      expect(section.lang).toBe(code);
      expect(section.dir).toBe(dir);
      expect(section.querySelector('#shopping-title')?.textContent).toBe(title);
      expect(page.querySelector('main')?.dir).toBe('ltr');
      expect(page.querySelector('#after-sales-title')?.textContent).toBe('After-sales workflows');
    });
});
