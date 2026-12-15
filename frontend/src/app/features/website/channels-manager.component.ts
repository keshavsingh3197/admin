import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { SettingsService } from '../../core/services/settings.service';
import { ConfigService } from '../../core/services/config.service';
import { I18nService } from '../../core/services/i18n.service';
import {
  CreatorChannelView,
  UpsertCreatorChannelRequest,
} from '../../core/models/settings.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';
import { UiMessage, msgFromError, msgKey } from '../localization/locale-format';

/**
 * Admin-only management UI for central ecosystem Creator Channels & Social Profiles.
 * Synchronizes channels (keshavsinghworld, OmkarShivBhakti, social accounts) across
 * AnimStudio AI, Social Analytics, Hindu Panchang, Pratiyogita, Blog & Portfolio via GET /api/config.
 */
@Component({
  selector: 'app-channels-manager',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, LoadingStateComponent],
  template: `
    <div class="cm-shell">
      <section class="cm-sidebar" [attr.aria-label]="i18n.t('admin.channels.list')">
        <div class="cm-sidebar-top">
          <label class="sr-only" for="cm-search">{{ i18n.t('admin.channels.filter') }}</label>
          <input id="cm-search" type="search" [ngModel]="query()" (ngModelChange)="query.set($event)"
                 [placeholder]="i18n.t('admin.channels.filterPlaceholder')" />
          <div class="cm-top-row">
            <span class="hint" aria-live="polite">{{ i18n.t('admin.channels.count', { shown: filteredChannels().length, total: channels().length }) }}</span>
            <button type="button" class="btn-primary btn-sm" (click)="newChannel()">+ {{ i18n.t('admin.channels.add') }}</button>
          </div>
        </div>

        @if (loading()) {
          <div class="cm-pad">
            <app-loading-state mode="list" [count]="5" [compact]="true" [title]="i18n.t('admin.channels.loading')" />
          </div>
        } @else if (loadFailed()) {
          <div class="cm-empty" role="alert">
            <span>{{ i18n.t('admin.channels.loadFailed') }}</span>
            <button type="button" class="btn-secondary btn-sm" (click)="reload()">{{ i18n.t('common.actions.retry') }}</button>
          </div>
        } @else if (!channels().length) {
          <div class="cm-empty">
            <strong>{{ i18n.t('admin.channels.empty') }}</strong>
            <span>{{ i18n.t('admin.channels.emptyHint') }}</span>
          </div>
        } @else if (!filteredChannels().length) {
          <div class="cm-empty">
            <span>{{ i18n.t('admin.channels.noMatch', { query: query() }) }}</span>
            <button type="button" class="btn-link" (click)="query.set('')">{{ i18n.t('admin.common.clearFilter') }}</button>
          </div>
        } @else {
          <ul class="cm-list">
            @for (ch of filteredChannels(); track ch.id) {
              <li>
                <button type="button" class="cm-item"
                        [class.active]="selected()?.id === ch.id"
                        [attr.aria-current]="selected()?.id === ch.id ? 'true' : null"
                        (click)="selectChannel(ch)">
                  <span class="cm-item-head">
                    <span class="badge info">{{ platformName(ch.platform) }}</span>
                    <strong class="truncate">{{ ch.name }}</strong>
                    @if (ch.isPrimary) { <span class="badge ok">{{ i18n.t('admin.channels.primary') }}</span> }
                  </span>
                  <span class="cm-item-sub">
                    <span class="truncate">{{ ch.handle || ch.key }}</span>
                    <span class="status" [class.ok]="ch.isEnabled" [class.neutral]="!ch.isEnabled">
                      {{ i18n.t(ch.isEnabled ? 'admin.common.enabled' : 'admin.common.disabled') }}
                    </span>
                  </span>
                  <span class="cm-targets">
                    @if (ch.showInAnalytics) { <span>{{ i18n.t('admin.nav.analytics') }}</span> }
                    @if (ch.showInPanchang) { <span>{{ i18n.t('admin.channels.target.panchang') }}</span> }
                    @if (ch.showInStudio) { <span>{{ i18n.t('admin.channels.target.studio') }}</span> }
                    @if (ch.showInFooter) { <span>{{ i18n.t('admin.channels.target.footer') }}</span> }
                  </span>
                </button>
              </li>
            }
          </ul>
        }
      </section>

      <form class="cm-editor" (ngSubmit)="save()" novalidate [attr.aria-busy]="busy()">
        <div class="cm-editor-head">
          <div>
            <h2>{{ selected() ? i18n.t('admin.channels.editTitle', { name: selected()!.name }) : i18n.t('admin.channels.newTitle') }}</h2>
            <p class="hint">{{ i18n.t('admin.channels.propagate.before') }} <code>/api/config</code>{{ i18n.t('admin.channels.propagate.after') }}</p>
          </div>
          @if (selected()?.url) {
            <a class="btn-secondary btn-sm" [href]="selected()!.url" target="_blank" rel="noopener noreferrer">
              {{ i18n.t('admin.channels.open') }} <span aria-hidden="true">↗</span><span class="sr-only">{{ i18n.t('common.label.opensNewTab') }}</span>
            </a>
          }
        </div>

        @if (error(); as err) { <div class="banner cm-msg" role="alert">{{ say(err) }}</div> }
        @if (message(); as msg) { <div class="banner ok cm-msg" role="status">{{ say(msg) }}</div> }

        <div class="cm-resolve-box">
          <label class="field-label" for="cm-resolve">{{ i18n.t('admin.channels.resolveLabel') }}</label>
          <div class="cm-resolve-row">
            <input id="cm-resolve" type="text" [(ngModel)]="resolveInput" name="resolveInput"
                   (keydown.enter)="$event.preventDefault(); resolveYouTube()"
                   [placeholder]="i18n.t('admin.channels.resolvePlaceholder')" />
            <button type="button" class="btn-secondary" [class.btn-spin]="resolving()" (click)="resolveYouTube()" [disabled]="resolving()">
              {{ i18n.t(resolving() ? 'admin.channels.resolving' : 'admin.channels.fetchLive') }}
            </button>
          </div>
        </div>

        <fieldset class="cm-grid">
          <legend class="sr-only">{{ i18n.t('admin.channels.details') }}</legend>
          <label class="field">
            <span>{{ i18n.t('admin.channels.key') }} <abbr class="req" [title]="i18n.t('common.label.required')">*</abbr></span>
            <input type="text" class="mono" [(ngModel)]="draft.key" name="key" required aria-required="true"
                   [attr.aria-invalid]="showErr('key')" [attr.aria-describedby]="showErr('key') ? 'cm-key-err' : null"
                   placeholder="keshavsinghworld" />
            @if (showErr('key')) { <small id="cm-key-err" class="err">{{ i18n.t('admin.common.keyRequired') }}</small> }
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.displayName') }} <abbr class="req" [title]="i18n.t('common.label.required')">*</abbr></span>
            <input type="text" [(ngModel)]="draft.name" name="name" required aria-required="true"
                   [attr.aria-invalid]="showErr('name')" [attr.aria-describedby]="showErr('name') ? 'cm-name-err' : null"
                   placeholder="Keshav Singh World" />
            @if (showErr('name')) { <small id="cm-name-err" class="err">{{ i18n.t('admin.channels.displayNameRequired') }}</small> }
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.handle') }}</span>
            <input type="text" class="mono" [(ngModel)]="draft.handle" name="handle" placeholder="@keshavsinghworld" />
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.platform') }}</span>
            <select [(ngModel)]="draft.platform" name="platform">
              <option value="YouTube">YouTube</option>
              <option value="Instagram">Instagram</option>
              <option value="Facebook">Facebook</option>
              <option value="GitHub">GitHub</option>
              <option value="LinkedIn">LinkedIn</option>
              <option value="X">X</option>
              <option value="Website">{{ platformName('Website') }}</option>
            </select>
          </label>
          <label class="field span-2">
            <span>{{ i18n.t('admin.channels.url') }} <abbr class="req" [title]="i18n.t('common.label.required')">*</abbr></span>
            <input type="url" class="mono" [(ngModel)]="draft.url" name="url" required aria-required="true"
                   [attr.aria-invalid]="showErr('url')" [attr.aria-describedby]="showErr('url') ? 'cm-url-err' : null"
                   placeholder="https://www.youtube.com/@keshavsinghworld" />
            @if (showErr('url')) { <small id="cm-url-err" class="err">{{ i18n.t('admin.common.urlRequired') }}</small> }
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.channelId') }}</span>
            <input type="text" class="mono" [(ngModel)]="draft.channelId" name="channelId" placeholder="UC..." />
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.common.sortOrder') }}</span>
            <input type="number" [(ngModel)]="draft.sortOrder" name="sortOrder" />
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.niche') }}</span>
            <input type="text" [(ngModel)]="draft.niche" name="niche" [placeholder]="i18n.t('admin.channels.nichePlaceholder')" />
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.tagline') }}</span>
            <input type="text" [(ngModel)]="draft.tagline" name="tagline" [placeholder]="i18n.t('admin.channels.taglinePlaceholder')" />
          </label>
          <label class="field span-2">
            <span>{{ i18n.t('admin.website.description') }}</span>
            <textarea rows="3" [(ngModel)]="draft.description" name="description"
                      [placeholder]="i18n.t('admin.channels.descriptionPlaceholder')"></textarea>
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.engineName') }}</span>
            <input type="text" [(ngModel)]="draft.engineName" name="engineName" placeholder="AnimStudio" />
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.visualsCredit') }}</span>
            <input type="text" [(ngModel)]="draft.visualsCredit" name="visualsCredit" placeholder="Omkar Shiv Bhakti 3D Devotional Animations" />
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.hashtags') }} <small class="faint">{{ i18n.t('admin.channels.commaSeparated') }}</small></span>
            <input type="text" class="mono" [(ngModel)]="hashtagsText" name="hashtags" placeholder="OmkarShivBhakti, AnimStudio, KeshavSingh" />
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.tags') }} <small class="faint">{{ i18n.t('admin.channels.commaSeparated') }}</small></span>
            <input type="text" class="mono" [(ngModel)]="tagsText" name="tags" placeholder="omkar shiv bhakti, bhakti, keshav singh" />
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.retiredHandles') }} <small class="faint">{{ i18n.t('admin.channels.seoFlagged') }}</small></span>
            <input type="text" class="mono" [(ngModel)]="retiredHandlesText" name="retiredHandles" placeholder="OMKR" />
          </label>
          <label class="field">
            <span>{{ i18n.t('admin.channels.retiredUrls') }} <small class="faint">{{ i18n.t('admin.channels.seoFlagged') }}</small></span>
            <input type="text" class="mono" [(ngModel)]="retiredUrlsText" name="retiredUrls" placeholder="youtube.com/@omkr-shiv" />
          </label>
        </fieldset>

        <fieldset class="cm-toggles">
          <legend>{{ i18n.t('admin.channels.visibilitySync') }}</legend>
          <label class="chk"><input type="checkbox" [(ngModel)]="draft.isEnabled" name="isEnabled" /> {{ i18n.t('admin.common.enabled') }}</label>
          <label class="chk"><input type="checkbox" [(ngModel)]="draft.isPrimary" name="isPrimary" /> {{ i18n.t('admin.channels.isPrimary') }}</label>
          <label class="chk"><input type="checkbox" [(ngModel)]="draft.showInAnalytics" name="showInAnalytics" /> {{ i18n.t('admin.channels.syncAnalytics') }}</label>
          <label class="chk"><input type="checkbox" [(ngModel)]="draft.showInPanchang" name="showInPanchang" /> {{ i18n.t('admin.channels.syncPanchang') }}</label>
          <label class="chk"><input type="checkbox" [(ngModel)]="draft.showInStudio" name="showInStudio" /> {{ i18n.t('admin.channels.syncStudio') }}</label>
          <label class="chk"><input type="checkbox" [(ngModel)]="draft.showInFooter" name="showInFooter" /> {{ i18n.t('admin.channels.showInFooter') }}</label>
        </fieldset>

        <div class="cm-actions">
          <button type="submit" class="btn-primary" [class.btn-spin]="busy()" [disabled]="busy()">
            {{ i18n.t(busy() ? 'admin.common.saving' : (selected() ? 'admin.channels.update' : 'admin.channels.create')) }}
          </button>
          <button type="button" class="btn-secondary" (click)="newChannel()" [disabled]="busy()">{{ i18n.t('admin.channels.resetNew') }}</button>
          <span class="grow"></span>
          @if (selected()) {
            <button type="button" class="btn-secondary cm-danger" (click)="remove()" [disabled]="busy()"
                    [attr.aria-label]="i18n.t('admin.channels.deleteAria', { name: selected()!.name })">{{ i18n.t('common.actions.delete') }}</button>
          }
        </div>
      </form>
    </div>
  `,
  styles: [`
    .cm-shell { display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: var(--space-4); margin-top: var(--space-4); align-items: start; }
    .cm-sidebar { border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); overflow: hidden; position: sticky; top: var(--space-4); }
    .cm-sidebar-top { padding: var(--space-3); border-bottom: 1px solid var(--border); display: grid; gap: var(--space-2); }
    .cm-top-row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
    .cm-pad { padding: var(--space-3); }
    .cm-list { list-style: none; margin: 0; padding: 0; max-height: 620px; overflow-y: auto; }
    .cm-item { width: 100%; text-align: left; border: 0; border-bottom: 1px solid var(--border); border-left: 3px solid transparent; padding: var(--space-3); background: transparent; color: var(--text); cursor: pointer; display: grid; gap: 0.3rem; font: inherit; }
    .cm-item:hover { background: var(--surface-2); }
    .cm-item.active { background: var(--brand-soft); border-left-color: var(--brand); }
    .cm-item-head { display: flex; align-items: center; gap: var(--space-1); min-width: 0; }
    .cm-item-sub { display: flex; justify-content: space-between; align-items: center; gap: var(--space-2); font-size: var(--text-sm); color: var(--muted); min-width: 0; }
    .cm-targets { display: flex; gap: 0.3rem; flex-wrap: wrap; }
    .cm-targets span { font-size: var(--text-xs); padding: 0.05rem 0.35rem; border-radius: var(--radius-sm); background: var(--surface-2); color: var(--muted); border: 1px solid var(--border); }
    .cm-empty { display: grid; justify-items: center; gap: var(--space-2); padding: var(--space-5) var(--space-4); text-align: center; color: var(--muted); }
    .cm-editor { border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); padding: var(--space-4); display: grid; gap: var(--space-4); }
    .cm-editor-head { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-3); }
    .cm-editor-head h2 { font-size: var(--text-lg); margin-bottom: var(--space-1); }
    .cm-editor-head p { margin: 0; }
    .cm-resolve-box { background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--radius-md); padding: var(--space-3); }
    .cm-resolve-row { display: flex; gap: var(--space-2); }
    fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
    .cm-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
    .span-2 { grid-column: span 2; }
    .req { color: var(--danger); text-decoration: none; }
    .err { display: block; margin-top: var(--space-1); color: var(--danger); font-size: var(--text-sm); }
    input[aria-invalid='true'] { border-color: var(--danger); }
    .mono { font-family: var(--font-mono); font-size: var(--text-sm); }
    .cm-toggles { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-2); }
    .cm-toggles legend { padding: 0 var(--space-1); font-size: var(--text-sm); font-weight: 600; color: var(--muted); }
    .cm-actions { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; position: sticky; bottom: 0; padding: var(--space-3) 0 0; background: var(--surface); border-top: 1px solid var(--border); }
    .cm-danger { color: var(--danger); border-color: var(--danger-border); }
    @media (max-width: 900px) {
      .cm-shell { grid-template-columns: 1fr; }
      .cm-sidebar { position: static; }
      .cm-list { max-height: 320px; }
      .cm-grid { grid-template-columns: 1fr; }
      .span-2 { grid-column: auto; }
      .cm-resolve-row, .cm-editor-head { flex-direction: column; align-items: stretch; }
    }
  `],
})
export class ChannelsManagerComponent implements OnInit {
  private readonly settings = inject(SettingsService);
  private readonly config = inject(ConfigService);
  protected readonly i18n = inject(I18nService);

  readonly channels = signal<CreatorChannelView[]>([]);
  readonly selected = signal<CreatorChannelView | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly resolving = signal(false);
  readonly message = signal<UiMessage | null>(null);
  readonly error = signal<UiMessage | null>(null);
  /** Set when the list request fails, so the sidebar can offer a retry instead of an empty list. */
  readonly loadFailed = signal(false);
  /** Set by a save attempt; required-field messages stay hidden until then so a blank form isn't red. */
  readonly submitted = signal(false);
  /** A signal (not a plain field) so `filteredChannels` actually recomputes as the user types. */
  readonly query = signal('');

  resolveInput = '';
  hashtagsText = '';
  tagsText = '';
  retiredHandlesText = '';
  retiredUrlsText = '';
  draft: UpsertCreatorChannelRequest = this.blankDraft();

  readonly filteredChannels = computed(() => {
    const q = this.query().trim().toLowerCase();
    const list = this.channels();
    if (!q) return list;
    return list.filter(c =>
      c.name.toLowerCase().includes(q) ||
      c.handle.toLowerCase().includes(q) ||
      c.key.toLowerCase().includes(q) ||
      c.platform.toLowerCase().includes(q)
    );
  });

  ngOnInit(): void {
    this.reload();
  }

  /** A message in the active language: a translation key, or the API's own text as sent. */
  say(m: UiMessage | null): string {
    if (!m) return '';
    return m.text ?? this.i18n.t(m.key ?? '', m.params);
  }

  /** Platform names are brands and stay as-is, except the generic "Website". */
  platformName(platform: string): string {
    return platform === 'Website' ? this.i18n.t('admin.analytics.website') : platform;
  }

  reload(): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.settings.listChannels().subscribe({
      next: list => {
        this.channels.set(list);
        this.loading.set(false);
        if (list.length > 0 && !this.selected()) {
          this.selectChannel(list[0]);
        }
      },
      error: () => {
        this.loading.set(false);
        this.loadFailed.set(true);
      },
    });
  }

  selectChannel(ch: CreatorChannelView): void {
    this.selected.set(ch);
    this.submitted.set(false);
    this.message.set(null);
    this.error.set(null);
    this.draft = {
      key: ch.key,
      name: ch.name,
      handle: ch.handle,
      platform: ch.platform,
      channelId: ch.channelId,
      url: ch.url,
      niche: ch.niche,
      tagline: ch.tagline,
      description: ch.description,
      engineName: ch.engineName,
      visualsCredit: ch.visualsCredit,
      hashtags: [...ch.hashtags],
      tags: [...ch.tags],
      retiredHandles: [...ch.retiredHandles],
      retiredUrls: [...ch.retiredUrls],
      isPrimary: ch.isPrimary,
      isEnabled: ch.isEnabled,
      showInAnalytics: ch.showInAnalytics,
      showInPanchang: ch.showInPanchang,
      showInStudio: ch.showInStudio,
      showInFooter: ch.showInFooter,
      sortOrder: ch.sortOrder,
    };
    this.hashtagsText = ch.hashtags.join(', ');
    this.tagsText = ch.tags.join(', ');
    this.retiredHandlesText = ch.retiredHandles.join(', ');
    this.retiredUrlsText = ch.retiredUrls.join(', ');
    this.resolveInput = ch.handle || ch.url;
  }

  newChannel(): void {
    this.selected.set(null);
    this.submitted.set(false);
    this.message.set(null);
    this.error.set(null);
    this.draft = {
      ...this.blankDraft(),
      sortOrder: (this.channels().length + 1) * 10,
    };
    this.hashtagsText = '';
    this.tagsText = '';
    this.retiredHandlesText = '';
    this.retiredUrlsText = '';
    this.resolveInput = '';
  }

  resolveYouTube(): void {
    const input = (this.resolveInput || this.draft.handle || this.draft.url).trim();
    if (!input) {
      this.error.set(msgKey('admin.channels.err.resolveInput'));
      return;
    }
    this.resolving.set(true);
    this.error.set(null);
    this.message.set(null);
    this.settings.resolveYouTubeChannel(input).subscribe({
      next: res => {
        this.resolving.set(false);
        this.draft.platform = 'YouTube';
        this.draft.channelId = res.channelId;
        if (!this.draft.name) this.draft.name = res.title;
        if (!this.draft.handle) this.draft.handle = res.handle;
        if (!this.draft.url) this.draft.url = res.handle.startsWith('@')
          ? `https://www.youtube.com/${res.handle}`
          : res.url;
        if (!this.draft.description && res.description) this.draft.description = res.description;
        if (!this.draft.key) {
          this.draft.key = (res.handle || res.channelId)
            .replace(/^@/, '')
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '');
        }
        this.message.set(msgKey('admin.channels.msg.resolved', { id: res.channelId, title: res.title }));
      },
      error: (err: HttpErrorResponse) => {
        this.resolving.set(false);
        this.error.set(msgFromError(err.error?.error, 'admin.channels.err.resolve'));
      },
    });
  }

  save(): void {
    this.error.set(null);
    this.message.set(null);
    this.submitted.set(true);
    if (!this.draft.key.trim() || !this.draft.name.trim() || !this.draft.url.trim()) {
      this.error.set(msgKey('admin.channels.err.required'));
      return;
    }
    const payload: UpsertCreatorChannelRequest = {
      ...this.draft,
      key: this.draft.key.trim().toLowerCase(),
      name: this.draft.name.trim(),
      handle: this.draft.handle.trim(),
      channelId: this.draft.channelId.trim(),
      url: this.draft.url.trim(),
      niche: this.draft.niche.trim(),
      tagline: this.draft.tagline.trim(),
      description: this.draft.description.trim(),
      engineName: this.draft.engineName.trim(),
      visualsCredit: this.draft.visualsCredit.trim(),
      hashtags: this.splitCsv(this.hashtagsText),
      tags: this.splitCsv(this.tagsText),
      retiredHandles: this.splitCsv(this.retiredHandlesText),
      retiredUrls: this.splitCsv(this.retiredUrlsText),
    };

    this.busy.set(true);
    const cur = this.selected();
    const op = cur
      ? this.settings.updateChannel(cur.id, payload)
      : this.settings.createChannel(payload);

    op.subscribe({
      next: saved => {
        this.busy.set(false);
        this.channels.update(list =>
          [...list.filter(x => x.id !== saved.id), saved].sort((a, b) => a.sortOrder - b.sortOrder)
        );
        this.selectChannel(saved);
        this.config.refresh();
        this.message.set(msgKey('admin.channels.msg.saved', { name: saved.name }));
      },
      error: (err: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(msgFromError(err.error?.error, 'admin.channels.err.save'));
      },
    });
  }

  remove(): void {
    const cur = this.selected();
    if (!cur || !confirm(this.i18n.t('admin.channels.confirm.delete', { name: cur.name }))) return;
    this.busy.set(true);
    this.settings.deleteChannel(cur.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.channels.update(list => list.filter(x => x.id !== cur.id));
        this.config.refresh();
        this.newChannel();
        this.message.set(msgKey('admin.channels.msg.deleted', { name: cur.name }));
      },
      error: () => {
        this.busy.set(false);
        this.error.set(msgKey('admin.channels.err.delete'));
      },
    });
  }

  /** True when a required field should show its inline error (only after a save attempt). */
  showErr(field: 'key' | 'name' | 'url'): boolean {
    return this.submitted() && !String(this.draft[field] ?? '').trim();
  }

  private splitCsv(raw: string): string[] {
    return raw.split(',').map(x => x.trim()).filter(Boolean);
  }

  private blankDraft(): UpsertCreatorChannelRequest {
    return {
      key: '',
      name: '',
      handle: '',
      platform: 'YouTube',
      channelId: '',
      url: '',
      niche: '',
      tagline: '',
      description: '',
      engineName: '',
      visualsCredit: '',
      hashtags: [],
      tags: [],
      retiredHandles: [],
      retiredUrls: [],
      isPrimary: false,
      isEnabled: true,
      showInAnalytics: true,
      showInPanchang: false,
      showInStudio: true,
      showInFooter: true,
      sortOrder: 10,
    };
  }
}
