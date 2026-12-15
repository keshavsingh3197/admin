import {
  ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, inject, signal, viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ShortLinksService } from '../../core/services/short-links.service';
import { ShortLink } from '../../core/models/short-link.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';
import { I18nService } from '../../core/services/i18n.service';
import { LocaleFormat } from '../inbox/locale-format';

/** Same rule the browser applies to type="url", made explicit so the message can say what is wrong. */
const HTTP_URL = /^https?:\/\/[^\s/$.?#][^\s]*$/i;
/** Letters, digits, dash and underscore — what survives in a URL path without escaping. */
const CODE_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;

@Component({
  selector: 'app-short-links',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, LoadingStateComponent],
  template: `
    <div class="shortlinks">
      <header class="head">
        <div>
          <h1 class="page-title"><span aria-hidden="true">🔗</span> {{ t('admin.nav.shortLinks') }}</h1>
          <p class="subtitle">{{ t('admin.shortLinks.subtitle') }}</p>
        </div>
        <button class="btn-primary" type="button" (click)="openForm($event)">+ {{ t('admin.shortLinks.new') }}</button>
      </header>

      @if (!loading() && links().length > 0) {
        <dl class="stats">
          <div><dt>{{ t('admin.shortLinks.stat.links') }}</dt><dd>{{ fmt.number(links().length) }}</dd></div>
          <div><dt>{{ t('admin.shortLinks.active') }}</dt><dd>{{ fmt.number(activeCount()) }}</dd></div>
          <div><dt>{{ t('admin.shortLinks.stat.totalClicks') }}</dt><dd>{{ fmt.number(totalClicks()) }}</dd></div>
        </dl>
      }

      @if (errorMessage()) {
        <div class="banner" role="alert">
          <span class="grow"><span aria-hidden="true">⚠️</span> {{ errorMessage() }}</span>
          <button class="btn-sm btn-secondary" type="button" (click)="load()">{{ t('common.actions.retry') }}</button>
        </div>
      }

      <p class="sr-only" aria-live="polite">{{ liveStatus() }}</p>

      @if (loading()) {
        <app-loading-state mode="table" [count]="4" [title]="t('admin.shortLinks.loading')" />
      } @else if (links().length === 0 && !errorMessage()) {
        <div class="empty card">
          <span class="empty-icon" aria-hidden="true">🔗</span>
          <strong>{{ t('admin.shortLinks.empty') }}</strong>
          <p>{{ t('admin.shortLinks.emptyHint') }}</p>
          <button class="btn-primary" type="button" (click)="openForm($event)">+ {{ t('admin.shortLinks.new') }}</button>
        </div>
      } @else if (links().length > 0) {
        <div class="table-wrap card-flush">
          <table class="tbl">
            <caption class="sr-only">{{ t('admin.nav.shortLinks') }}</caption>
            <thead>
              <tr>
                <th scope="col">{{ t('admin.shortLinks.col.link') }}</th>
                <th scope="col">{{ t('admin.shortLinks.col.target') }}</th>
                <th scope="col">{{ t('admin.common.status') }}</th>
                <th scope="col" class="num">{{ t('admin.shortLinks.col.clicks') }}</th>
                <th scope="col">{{ t('admin.common.created') }}</th>
                <th scope="col">{{ t('admin.shortLinks.col.expires') }}</th>
                <th scope="col"><span class="sr-only">{{ t('admin.common.actions') }}</span></th>
              </tr>
            </thead>
            <tbody>
              @for (link of links(); track link.id) {
                <tr [class.expired]="isExpired(link)">
                  <td>
                    <button class="linkish code" type="button" (click)="copy(link)" [title]="shareUrl(link)"
                            [attr.aria-label]="t('admin.shortLinks.copyAria', { code: link.code })">
                      {{ link.code }}
                      <span class="copy-hint" aria-hidden="true">{{ copiedId() === link.id ? '✓ ' + t('admin.common.copied') : '📋' }}</span>
                    </button>
                  </td>
                  <td class="target">
                    <a [href]="link.targetUrl" target="_blank" rel="noopener noreferrer" [title]="link.targetUrl">{{ link.targetUrl }}</a>
                  </td>
                  <td>
                    @if (isExpired(link)) { <span class="badge neutral">{{ t('admin.shortLinks.expired') }}</span> }
                    @else { <span class="badge ok">{{ t('admin.shortLinks.active') }}</span> }
                  </td>
                  <td class="num">{{ fmt.number(link.clicks) }}</td>
                  <td class="nowrap">{{ fmt.date(link.createdAt, 'date') }}</td>
                  <td class="nowrap">{{ link.expiresAt ? fmt.date(link.expiresAt, 'dateTime') : t('admin.shortLinks.never') }}</td>
                  <td>
                    <div class="actions">
                      <button class="icon-btn" type="button" (click)="edit(link, $event)"
                              [attr.aria-label]="t('admin.common.editItem', { name: link.code })" [title]="t('common.actions.edit')"><span aria-hidden="true">✏️</span></button>
                      <button class="icon-btn danger" type="button" (click)="remove(link)"
                              [disabled]="deletingId() === link.id"
                              [attr.aria-label]="t('admin.common.deleteItem', { name: link.code })" [title]="t('common.actions.delete')"><span aria-hidden="true">🗑️</span></button>
                    </div>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      @if (showForm()) {
        <div class="scrim" (click)="cancelForm()" (keydown.escape)="cancelForm()">
          <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="sl-dialog-title"
               (click)="$event.stopPropagation()">
            <h2 id="sl-dialog-title">{{ t(editingLink ? 'admin.shortLinks.editTitle' : 'admin.shortLinks.newTitle') }}</h2>
            <form (ngSubmit)="save()" novalidate>
              <div class="field">
                <label for="sl-url" class="field-label">{{ t('admin.shortLinks.destination') }} <span class="req" aria-hidden="true">*</span></label>
                <input #firstField id="sl-url" name="targetUrl" class="input" type="url" required autocomplete="url"
                       placeholder="https://example.com/very/long/path" [(ngModel)]="form.targetUrl"
                       [attr.aria-invalid]="!!urlError()" [attr.aria-describedby]="urlError() ? 'sl-url-err' : null" />
                @if (urlError()) { <p id="sl-url-err" class="field-err">{{ urlError() }}</p> }
              </div>
              @if (!editingLink) {
                <div class="field">
                  <label for="sl-code" class="field-label">{{ t('admin.shortLinks.customCode') }} <span class="faint">({{ t('admin.common.optionalLower') }})</span></label>
                  <input id="sl-code" name="code" class="input" [placeholder]="t('admin.shortLinks.codePlaceholder')" [(ngModel)]="form.code"
                         [attr.aria-invalid]="!!codeError()" aria-describedby="sl-code-hint" />
                  <p id="sl-code-hint" class="hint" [class.field-err]="!!codeError()">
                    {{ codeError() || t('admin.shortLinks.codeHint') }}
                  </p>
                </div>
              } @else {
                <p class="hint">{{ t('admin.shortLinks.codeFixedBefore') }} <strong>{{ editingLink.code }}</strong> {{ t('admin.shortLinks.codeFixedAfter') }}</p>
              }
              <div class="field">
                <label for="sl-exp" class="field-label">{{ t('admin.shortLinks.col.expires') }} <span class="faint">({{ t('admin.common.optionalLower') }})</span></label>
                <input id="sl-exp" name="expiresAtLocal" class="input" type="datetime-local" [(ngModel)]="form.expiresAtLocal" />
              </div>
              @if (formError()) { <p class="banner" role="alert">{{ formError() }}</p> }
              <div class="form-actions">
                <button class="btn-secondary" type="button" (click)="cancelForm()">{{ t('common.actions.cancel') }}</button>
                <button class="btn-primary" type="submit" [class.btn-spin]="saving()" [disabled]="saving()">
                  {{ t(saving() ? 'admin.common.saving' : (editingLink ? 'admin.common.saveChanges' : 'admin.shortLinks.create')) }}
                </button>
              </div>
            </form>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .shortlinks { padding: var(--space-6); max-width: var(--content-max); margin: 0 auto; display: grid; gap: var(--space-4); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-4); flex-wrap: wrap; }
    .subtitle { margin: var(--space-1) 0 0; }

    .stats { display: flex; gap: var(--space-3); flex-wrap: wrap; margin: 0; }
    .stats div { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-md);
      padding: var(--space-2) var(--space-4); min-width: 7rem; }
    .stats dt { font-size: var(--text-xs); color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
    .stats dd { margin: 0; font-size: var(--text-lg); font-weight: 700; font-variant-numeric: tabular-nums; }

    .tbl thead th { position: sticky; top: 0; z-index: 1; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .nowrap { white-space: nowrap; }
    .target { max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .target a { color: var(--text); text-decoration: none; }
    .target a:hover { color: var(--brand); text-decoration: underline; }
    tr.expired td:not(:last-child) { color: var(--muted); }
    .code { font-family: var(--font-mono); white-space: nowrap; }
    .copy-hint { margin-left: var(--space-1); font-family: var(--font-family); font-weight: 400; color: var(--muted); }
    .actions { display: flex; gap: var(--space-1); justify-content: flex-end; }
    .icon-btn.danger:hover:not(:disabled) { border-color: var(--danger-border); background: var(--danger-soft); }

    .empty { gap: var(--space-2); }
    .empty p { margin: 0; max-width: 32rem; }
    .empty strong { color: var(--text); }
    .empty-icon { font-size: 2.5rem; }

    .field { margin-bottom: var(--space-4); }
    .field-err { color: var(--danger); font-size: var(--text-sm); margin: var(--space-1) 0 0; }
    .hint { margin: var(--space-1) 0 0; }
    .req { color: var(--danger); }
    .input[aria-invalid='true'] { border-color: var(--danger); }
    .form-actions { display: flex; justify-content: flex-end; gap: var(--space-3); margin-top: var(--space-2); flex-wrap: wrap; }

    .scrim { position: fixed; inset: 0; background: var(--overlay); display: flex; align-items: center;
      justify-content: center; z-index: 1000; padding: var(--space-4); }
    .dialog { background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: var(--radius-lg);
      padding: var(--space-5); width: 100%; max-width: 460px; max-height: calc(100vh - 2rem); overflow: auto; box-shadow: var(--shadow-lg); }
    .dialog h2 { margin: 0 0 var(--space-4); font-size: var(--text-xl); }

    @media (max-width: 640px) {
      .shortlinks { padding: var(--space-4); }
      .head .btn-primary { width: 100%; }
      .form-actions button { flex: 1; }
    }
  `]
})
export class ShortLinksComponent implements OnInit {
  private readonly i18n = inject(I18nService);
  /** Template shorthand; a method call (not a pure pipe) so a language switch re-renders in place. */
  protected readonly t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected readonly fmt = new LocaleFormat(this.i18n);

  links = signal<ShortLink[]>([]);
  loading = signal(false);
  saving = signal(false);
  showForm = signal(false);
  errorMessage = signal<string | null>(null);
  formError = signal<string | null>(null);
  copiedId = signal<string | null>(null);
  deletingId = signal<string | null>(null);
  liveStatus = signal('');
  /** Set once the user tries to submit, so a fresh dialog doesn't open covered in red. */
  submitted = signal(false);
  editingLink: ShortLink | null = null;

  private readonly firstField = viewChild<ElementRef<HTMLInputElement>>('firstField');
  /** Where focus goes back to when the dialog closes. */
  private returnFocus: HTMLElement | null = null;

  readonly totalClicks = computed(() => this.links().reduce((sum, l) => sum + l.clicks, 0));
  readonly activeCount = computed(() => this.links().filter(l => !this.isExpired(l)).length);

  form = { targetUrl: '', code: '', expiresAtLocal: '' };

  constructor(private shortLinksApi: ShortLinksService) {}

  ngOnInit() {
    this.load();
  }

  load() {
    this.loading.set(true);
    this.errorMessage.set(null);
    this.shortLinksApi.getAll().subscribe({
      next: (data) => { this.links.set(data); this.loading.set(false); },
      error: () => {
        this.errorMessage.set(this.t('admin.shortLinks.err.load'));
        this.loading.set(false);
      }
    });
  }

  urlError(): string | null {
    if (!this.submitted()) return null;
    const url = this.form.targetUrl.trim();
    if (!url) return this.t('admin.shortLinks.err.urlRequired');
    if (!HTTP_URL.test(url)) return this.t('admin.shortLinks.err.urlInvalid');
    return null;
  }

  codeError(): string | null {
    if (!this.submitted() || this.editingLink) return null;
    const code = this.form.code.trim();
    return code && !CODE_PATTERN.test(code) ? this.t('admin.shortLinks.err.code') : null;
  }

  isExpired(link: ShortLink): boolean {
    return !!link.expiresAt && new Date(link.expiresAt).getTime() <= Date.now();
  }

  shareUrl(link: ShortLink): string {
    return this.shortLinksApi.shareUrl(link.code);
  }

  copy(link: ShortLink) {
    const url = this.shareUrl(link);
    if (!navigator.clipboard) {
      this.liveStatus.set(this.t('admin.shortLinks.copyUnavailable', { url }));
      return;
    }
    navigator.clipboard.writeText(url).then(
      () => {
        this.copiedId.set(link.id ?? null);
        this.liveStatus.set(this.t('admin.shortLinks.copiedUrl', { url }));
        setTimeout(() => this.copiedId.set(null), 1500);
      },
      () => this.liveStatus.set(this.t('admin.shortLinks.copyFailed', { url })),
    );
  }

  openForm(event?: Event) {
    this.editingLink = null;
    this.form = { targetUrl: '', code: '', expiresAtLocal: '' };
    this.openDialog(event);
  }

  edit(link: ShortLink, event?: Event) {
    this.editingLink = link;
    this.form = {
      targetUrl: link.targetUrl,
      code: link.code,
      expiresAtLocal: link.expiresAt ? toLocalInputValue(link.expiresAt) : '',
    };
    this.openDialog(event);
  }

  private openDialog(event?: Event) {
    this.returnFocus = (event?.currentTarget as HTMLElement | null) ?? (document.activeElement as HTMLElement | null);
    this.formError.set(null);
    this.submitted.set(false);
    this.showForm.set(true);
    setTimeout(() => this.firstField()?.nativeElement.focus());
  }

  cancelForm() {
    if (this.saving()) return;
    this.closeDialog();
  }

  private closeDialog() {
    this.showForm.set(false);
    this.editingLink = null;
    const target = this.returnFocus;
    this.returnFocus = null;
    setTimeout(() => target?.focus());
  }

  save() {
    this.submitted.set(true);
    if (this.urlError() || this.codeError()) {
      this.firstField()?.nativeElement.focus();
      return;
    }
    this.formError.set(null);
    this.saving.set(true);
    const expiresAt = this.form.expiresAtLocal ? new Date(this.form.expiresAtLocal).toISOString() : null;
    const targetUrl = this.form.targetUrl.trim();
    const wasEditing = !!this.editingLink;

    const onError = (err: HttpErrorResponse) => {
      this.formError.set(typeof err.error === 'string' ? err.error : this.t('admin.shortLinks.err.save'));
      this.saving.set(false);
    };
    const onSuccess = () => {
      this.saving.set(false);
      this.closeDialog();
      this.liveStatus.set(this.t(wasEditing ? 'admin.shortLinks.updated' : 'admin.shortLinks.created'));
      this.load();
    };

    if (this.editingLink?.id) {
      this.shortLinksApi.update(this.editingLink.id, { targetUrl, expiresAt }).subscribe({ next: onSuccess, error: onError });
    } else {
      this.shortLinksApi.create({ targetUrl, code: this.form.code.trim() || null, expiresAt }).subscribe({ next: onSuccess, error: onError });
    }
  }

  remove(link: ShortLink) {
    if (!link.id || !confirm(this.t('admin.shortLinks.confirmDelete', { code: link.code }))) return;
    this.deletingId.set(link.id);
    this.shortLinksApi.delete(link.id).subscribe({
      next: () => {
        this.deletingId.set(null);
        this.liveStatus.set(this.t('admin.shortLinks.deleted', { code: link.code }));
        this.load();
      },
      error: () => {
        this.deletingId.set(null);
        this.errorMessage.set(this.t('admin.shortLinks.err.delete'));
      }
    });
  }
}

/**
 * A UTC ISO timestamp as the `yyyy-MM-ddTHH:mm` wall-clock value a `datetime-local` input expects,
 * in the browser's zone. Slicing the ISO string instead would show UTC as if it were local time, and
 * save() (which reads the input as local) would then shift the expiry by the UTC offset on every edit.
 */
export function toLocalInputValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
