import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { ConfigService } from '../core/services/config.service';
import { I18nService } from '../core/services/i18n.service';

/**
 * The Hindi/English switch. Used in the topbar and on the signed-out pages (sign-in, request access),
 * so a visitor can change language before they have an account.
 *
 * Choosing writes the shared `ks_lang` cookie (so every keshavsingh.in app follows) and switches in
 * place — no reload, no lost form input.
 */
@Component({
  selector: 'app-language-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (i18n.showPicker()) {
      <label class="lang-picker" [class.compact]="compact()">
        <span class="sr-only">{{ i18n.t('common.label.language') }}</span>
        <span aria-hidden="true" class="lang-ico">{{ config.icon(config.keys.iconLanguage, '🌐') }}</span>
        <select [value]="i18n.locale()" (change)="choose($event)" [title]="i18n.t('common.label.language')">
          @for (l of i18n.locales(); track l.code) {
            <option [value]="l.code" [selected]="l.code === i18n.locale()" [attr.lang]="l.code">{{ l.nativeName }}</option>
          }
        </select>
      </label>
    }
  `,
  styles: [`
    .lang-picker { display: inline-flex; align-items: center; gap: var(--space-1); }
    .lang-picker .lang-ico { font-size: 0.95rem; opacity: 0.8; }
    .lang-picker select {
      width: auto; max-width: 9rem; padding: 0.3rem 0.4rem;
      font-size: var(--text-sm); cursor: pointer;
    }
    .lang-picker.compact .lang-ico { display: none; }
  `],
})
export class LanguagePickerComponent {
  protected readonly i18n = inject(I18nService);
  protected readonly config = inject(ConfigService);

  /** Hides the globe glyph where space is tight. */
  readonly compact = input(false);

  choose(event: Event): void {
    this.i18n.use((event.target as HTMLSelectElement).value);
  }
}
