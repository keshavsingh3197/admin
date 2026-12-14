import {
  ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, signal, viewChild,
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ShortLinksService } from '../../core/services/short-links.service';
import { ShortLink } from '../../core/models/short-link.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';

/** Same rule the browser applies to type="url", made explicit so the message can say what is wrong. */
const HTTP_URL = /^https?:\/\/[^\s/$.?#][^\s]*$/i;
/** Letters, digits, dash and underscore — what survives in a URL path without escaping. */
const CODE_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;

@Component({
  selector: 'app-short-links',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, DatePipe, LoadingStateComponent],
  template: `
    <div class="shortlinks">
      <header class="head">
        <div>
          <h1 class="page-title"><span aria-hidden="true">🔗</span> Short Links</h1>
          <p class="subtitle">Short, shareable redirects to long URLs. Click a code to copy its link.</p>
        </div>
        <button class="btn-primary" type="button" (click)="openForm($event)">+ New link</button>
      </header>

      @if (!loading() && links().length > 0) {
        <dl class="stats">
          <div><dt>Links</dt><dd>{{ links().length }}</dd></div>
          <div><dt>Active</dt><dd>{{ activeCount() }}</dd></div>
          <div><dt>Total clicks</dt><dd>{{ totalClicks() | number }}</dd></div>
        </dl>
      }

      @if (errorMessage()) {
        <div class="banner" role="alert">
          <span class="grow">⚠️ {{ errorMessage() }}</span>
          <button class="btn-sm btn-secondary" type="button" (click)="load()">Retry</button>
        </div>
      }

      <p class="sr-only" aria-live="polite">{{ liveStatus() }}</p>

      @if (loading()) {
        <app-loading-state mode="table" [count]="4" title="Loading short links…" />
      } @else if (links().length === 0 && !errorMessage()) {
        <div class="empty card">
          <span class="empty-icon" aria-hidden="true">🔗</span>
          <strong>No short links yet</strong>
          <p>Shorten your first URL to get a link that is easy to share and track.</p>
          <button class="btn-primary" type="button" (click)="openForm($event)">+ New link</button>
        </div>
      } @else if (links().length > 0) {
        <div class="table-wrap card-flush">
          <table class="tbl">
            <caption class="sr-only">Short links</caption>
            <thead>
              <tr>
                <th scope="col">Link</th>
                <th scope="col">Target</th>
                <th scope="col">Status</th>
                <th scope="col" class="num">Clicks</th>
                <th scope="col">Created</th>
                <th scope="col">Expires</th>
                <th scope="col"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              @for (link of links(); track link.id) {
                <tr [class.expired]="isExpired(link)">
                  <td>
                    <button class="linkish code" type="button" (click)="copy(link)" [title]="shareUrl(link)"
                            [attr.aria-label]="'Copy short link ' + link.code">
                      {{ link.code }}
                      <span class="copy-hint" aria-hidden="true">{{ copiedId() === link.id ? '✓ copied' : '📋' }}</span>
                    </button>
                  </td>
                  <td class="target">
                    <a [href]="link.targetUrl" target="_blank" rel="noopener noreferrer" [title]="link.targetUrl">{{ link.targetUrl }}</a>
                  </td>
                  <td>
                    @if (isExpired(link)) { <span class="badge neutral">Expired</span> }
                    @else { <span class="badge ok">Active</span> }
                  </td>
                  <td class="num">{{ link.clicks | number }}</td>
                  <td class="nowrap">{{ link.createdAt | date:'mediumDate' }}</td>
                  <td class="nowrap">{{ link.expiresAt ? (link.expiresAt | date:'short') : 'Never' }}</td>
                  <td>
                    <div class="actions">
                      <button class="icon-btn" type="button" (click)="edit(link, $event)"
                              [attr.aria-label]="'Edit ' + link.code" title="Edit">✏️</button>
                      <button class="icon-btn danger" type="button" (click)="remove(link)"
                              [disabled]="deletingId() === link.id"
                              [attr.aria-label]="'Delete ' + link.code" title="Delete">🗑️</button>
                    </div>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      @if (showForm()) {
        <div class="scrim" (click)="cancelForm()">
          <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="sl-dialog-title"
               (click)="$event.stopPropagation()" (keydown.escape)="cancelForm()">
            <h2 id="sl-dialog-title">{{ editingLink ? 'Edit short link' : 'New short link' }}</h2>
            <form (ngSubmit)="save()" novalidate>
              <div class="field">
                <label for="sl-url" class="field-label">Destination URL <span class="req" aria-hidden="true">*</span></label>
                <input #firstField id="sl-url" name="targetUrl" class="input" type="url" required autocomplete="url"
                       placeholder="https://example.com/very/long/path" [(ngModel)]="form.targetUrl"
                       [attr.aria-invalid]="!!urlError()" [attr.aria-describedby]="urlError() ? 'sl-url-err' : null" />
                @if (urlError()) { <p id="sl-url-err" class="field-err">{{ urlError() }}</p> }
              </div>
              @if (!editingLink) {
                <div class="field">
                  <label for="sl-code" class="field-label">Custom code <span class="faint">(optional)</span></label>
                  <input id="sl-code" name="code" class="input" placeholder="e.g. my-link" [(ngModel)]="form.code"
                         [attr.aria-invalid]="!!codeError()" aria-describedby="sl-code-hint" />
                  <p id="sl-code-hint" class="hint" [class.field-err]="!!codeError()">
                    {{ codeError() || '3–32 letters, digits, - or _. Leave blank for a random code.' }}
                  </p>
                </div>
              } @else {
                <p class="hint">Code <strong>{{ editingLink.code }}</strong> can't be changed once shared.</p>
              }
              <div class="field">
                <label for="sl-exp" class="field-label">Expires <span class="faint">(optional)</span></label>
                <input id="sl-exp" name="expiresAtLocal" class="input" type="datetime-local" [(ngModel)]="form.expiresAtLocal" />
              </div>
              @if (formError()) { <p class="banner" role="alert">{{ formError() }}</p> }
              <div class="form-actions">
                <button class="btn-secondary" type="button" (click)="cancelForm()">Cancel</button>
                <button class="btn-primary" type="submit" [class.btn-spin]="saving()" [disabled]="saving()">
                  {{ saving() ? 'Saving…' : (editingLink ? 'Save changes' : 'Create link') }}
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
        this.errorMessage.set('Failed to load short links.');
        this.loading.set(false);
      }
    });
  }

  urlError(): string | null {
    if (!this.submitted()) return null;
    const url = this.form.targetUrl.trim();
    if (!url) return 'Enter the URL this link should open.';
    if (!HTTP_URL.test(url)) return 'Enter a full URL starting with http:// or https://.';
    return null;
  }

  codeError(): string | null {
    if (!this.submitted() || this.editingLink) return null;
    const code = this.form.code.trim();
    return code && !CODE_PATTERN.test(code) ? 'Use 3–32 letters, digits, - or _.' : null;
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
      this.liveStatus.set(`Copy isn't available here. The link is ${url}`);
      return;
    }
    navigator.clipboard.writeText(url).then(
      () => {
        this.copiedId.set(link.id ?? null);
        this.liveStatus.set(`Copied ${url}`);
        setTimeout(() => this.copiedId.set(null), 1500);
      },
      () => this.liveStatus.set(`Couldn't copy. The link is ${url}`),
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
      expiresAtLocal: link.expiresAt ? toLocalInput(link.expiresAt) : '',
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
      this.formError.set(typeof err.error === 'string' ? err.error : 'Failed to save the short link.');
      this.saving.set(false);
    };
    const onSuccess = () => {
      this.saving.set(false);
      this.closeDialog();
      this.liveStatus.set(wasEditing ? 'Short link updated.' : 'Short link created.');
      this.load();
    };

    if (this.editingLink?.id) {
      this.shortLinksApi.update(this.editingLink.id, { targetUrl, expiresAt }).subscribe({ next: onSuccess, error: onError });
    } else {
      this.shortLinksApi.create({ targetUrl, code: this.form.code.trim() || null, expiresAt }).subscribe({ next: onSuccess, error: onError });
    }
  }

  remove(link: ShortLink) {
    if (!link.id || !confirm(`Delete the short link "${link.code}"? Anyone using it will get a not-found page.`)) return;
    this.deletingId.set(link.id);
    this.shortLinksApi.delete(link.id).subscribe({
      next: () => {
        this.deletingId.set(null);
        this.liveStatus.set(`Deleted ${link.code}.`);
        this.load();
      },
      error: () => {
        this.deletingId.set(null);
        this.errorMessage.set('Failed to delete the short link. Please try again.');
      }
    });
  }
}

/** An ISO timestamp as the local "yyyy-MM-ddTHH:mm" a datetime-local input expects. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
