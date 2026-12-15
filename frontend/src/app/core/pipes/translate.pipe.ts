import { Pipe, PipeTransform, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service';

/**
 * `{{ 'common.actions.save' | t }}` — the terse form of {@link I18nService.t}.
 *
 * Impure on purpose. A pure pipe is memoised on its arguments, so after a language switch it kept
 * returning the string it had cached for the OLD language — the key had not changed, so Angular never
 * called it again, and pages using the pipe stayed in English after choosing Hindi (or vice versa).
 * The lookup is a map read, so running it on every check is cheap.
 */
@Pipe({ name: 't', pure: false })
export class TranslatePipe implements PipeTransform {
  private i18n = inject(I18nService);

  transform(key: string, params?: Record<string, string | number>): string {
    return this.i18n.t(key, params);
  }
}
