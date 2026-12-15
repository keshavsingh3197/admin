import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { UserSession } from '../../core/models/session.models';
import { AuthService } from '../../core/services/auth.service';
import { I18nService } from '../../core/services/i18n.service';
import { SessionsService } from '../../core/services/sessions.service';
import { LoadingStateComponent } from '../../shared/loading-state.component';

@Component({
  selector: 'app-sessions',
  imports: [LoadingStateComponent],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <p class="eyebrow">{{ t('admin.sessions.eyebrow') }}</p>
          <h1 class="page-title">{{ t('admin.sessions.title') }}</h1>
          <p class="subtitle">{{ t('admin.sessions.subtitle') }}</p>
        </div>
        <div class="head-actions">
          <button class="btn-secondary" [class.btn-spin]="loading()" type="button" [disabled]="loading()" (click)="load()">{{ loading() ? t('common.state.refreshing') : t('common.actions.refresh') }}</button>
          @if (hasOthers()) {
            <button class="btn-danger" [class.btn-spin]="revokingOthers()" type="button" [disabled]="loading() || revokingOthers()" (click)="revokeOthers()">{{ revokingOthers() ? t('admin.sessions.signingOutOthers') : t('admin.sessions.signOutOthers') }}</button>
          }
        </div>
      </header>

      <div aria-live="polite" aria-atomic="true">
        @if (message()) {
          <div class="banner" [class.ok]="messageOk()">
            <span class="grow">{{ message() }}</span>
            <button class="btn-link dismiss" type="button" [attr.aria-label]="t('common.actions.dismissMessage')" (click)="message.set('')">✕</button>
          </div>
        }
      </div>

      @if (loading() && !sessions().length) { <app-loading-state mode="list" [count]="3" [title]="t('admin.sessions.loading')" /> }
      @else if (loadFailed() && !sessions().length) {
        <div class="card state" role="alert">
          <strong>{{ t('admin.sessions.loadFailed') }}</strong>
          <span class="muted">{{ t('common.error.checkConnection') }}</span>
          <button class="btn-secondary" type="button" (click)="load()">{{ t('common.actions.retry') }}</button>
        </div>
      }
      @else if (!sessions().length) {
        <div class="card state"><strong>{{ t('admin.sessions.empty') }}</strong><span class="muted">{{ t('admin.sessions.emptyHint') }}</span></div>
      }
      @else {
        <ul class="session-list card card-flush" [attr.aria-busy]="loading()" [attr.aria-label]="t('admin.sessions.listAria')">
          @for (session of sessions(); track session.id) {
            <li [class.current]="session.isCurrent">
              <div class="app-mark" aria-hidden="true">{{ session.appKey.slice(0, 2).toUpperCase() }}</div>
              <div class="details">
                <div class="title-row"><h2>{{ appDisplayName(session.appKey) }}</h2>@if (session.isCurrent) { <span class="status ok">{{ t('admin.sessions.thisSession') }}</span> }</div>
                <strong>{{ session.deviceLabel || t('admin.sessions.unknownDevice') }}</strong>
                <span>{{ t('admin.sessions.signedInExpires', { signedIn: fmtDate(session.createdAt), expires: fmtDate(session.expiresAt) }) }}</span>
              </div>
              <button class="btn-secondary btn-sm revoke" [class.btn-spin]="revokingId() === session.id" type="button"
                      [disabled]="revokingId() !== null"
                      [attr.aria-label]="t(session.isCurrent ? 'admin.sessions.signOutAria' : 'admin.sessions.revokeAria', { app: appDisplayName(session.appKey), device: session.deviceLabel || t('admin.sessions.unknownDevice') })"
                      (click)="revoke(session)">{{ revokingId() === session.id ? t('admin.sessions.removing') : (session.isCurrent ? t('admin.nav.signout') : t('admin.sessions.revoke')) }}</button>
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: [`
    .page { display: grid; gap: var(--space-4); max-width: 860px; }
    .page-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
    .head-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .eyebrow { margin: 0 0 var(--space-1); color: var(--brand); font-size: var(--text-xs); font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; }
    .subtitle { margin: var(--space-1) 0 0; max-width: 65ch; }
    .dismiss { color: inherit; padding: 0 var(--space-1); }
    .state { display: grid; justify-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; }
    .session-list { list-style: none; margin: 0; padding: 0; }
    .session-list[aria-busy='true'] { opacity: 0.6; transition: opacity var(--transition); }
    .session-list li { display: grid; grid-template-columns: 44px 1fr auto; gap: var(--space-4); align-items: center; padding: var(--space-4); border-bottom: 1px solid var(--border); }
    .session-list li:last-child { border-bottom: 0; }
    .session-list li.current { background: color-mix(in srgb, var(--success-soft) 45%, transparent); }
    .app-mark { width: 44px; height: 44px; display: grid; place-items: center; border: 1px solid var(--brand-border); border-radius: var(--radius-md); background: var(--brand-soft); color: var(--brand); font-weight: 800; }
    .details { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
    .details h2 { margin: 0; font-size: var(--text-md); }
    .details > strong { font-size: var(--text-base); font-weight: 600; }
    .details > span { color: var(--muted); font-size: var(--text-sm); }
    .title-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .revoke { color: var(--danger); border-color: var(--danger-border); }
    .revoke:hover:not(:disabled) { background: var(--danger-soft); }
    @media (max-width: 600px) {
      .session-list li { grid-template-columns: 44px 1fr; }
      .session-list .revoke { grid-column: 2; justify-self: start; }
    }
  `],
})
export class SessionsComponent implements OnInit {
  private readonly api = inject(SessionsService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly i18n = inject(I18nService);
  readonly sessions = signal<UserSession[]>([]);
  readonly loading = signal(true);
  readonly revokingId = signal<string | null>(null);
  readonly message = signal('');
  readonly messageOk = signal(false);
  readonly loadFailed = signal(false);
  readonly revokingOthers = signal(false);
  readonly hasOthers = computed(() => this.sessions().some((s) => !s.isCurrent));

  /** Known *.keshavsingh.in app keys, shown plainly instead of a raw slug — every session belongs to
   *  one of these, and "which site am I looking at" should never take a second guess. Each maps to a
   *  translation key, so the name reads in the active language. */
  private static readonly APP_NAMES: Record<string, string> = {
    admin: 'admin.sessions.app.admin',
    hub: 'admin.sessions.app.hub',
    blog: 'admin.sessions.app.blog',
    'content-blog': 'admin.sessions.app.blog',
    portfolio: 'admin.sessions.app.portfolio',
    'ghar-ledger': 'admin.sessions.app.gharLedger',
    pratiyogita: 'admin.sessions.app.pratiyogita',
    studio: 'admin.sessions.app.studio',
    'social-analytics': 'admin.sessions.app.socialAnalytics',
    'hindu-panchang': 'admin.sessions.app.hinduPanchang',
  };

  t(key: string, params?: Record<string, string | number>): string { return this.i18n.t(key, params); }

  /** Medium date + time in the active language ('hi-IN' / 'en-IN'). */
  fmtDate(value: string): string {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat(this.i18n.locale() === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(d);
  }

  appDisplayName(appKey: string): string {
    const key = SessionsComponent.APP_NAMES[appKey.toLowerCase()];
    return key ? this.t(key)
      : appKey.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.api.list().subscribe({
      next: (sessions) => { this.sessions.set(sessions); this.loading.set(false); },
      error: () => {
        this.loading.set(false);
        this.loadFailed.set(true);
        // With rows already on screen a failed refresh is a message, not an empty page.
        if (this.sessions().length) { this.messageOk.set(false); this.message.set(this.t('admin.sessions.refreshFailed')); }
      },
    });
  }

  revoke(session: UserSession) {
    const app = this.appDisplayName(session.appKey);
    if (!confirm(session.isCurrent ? this.t('admin.sessions.confirmSignOut', { app }) : this.t('admin.sessions.confirmRevoke', { app, device: session.deviceLabel || this.t('admin.sessions.unknownDevice') }))) return;
    this.message.set('');
    this.revokingId.set(session.id);
    this.api.revoke(session.id).subscribe({ next: () => {
      this.revokingId.set(null);
      if (session.isCurrent) { this.auth.forceClear(); void this.router.navigate(['/login']); return; }
      this.sessions.update((items) => items.filter((item) => item.id !== session.id));
      this.messageOk.set(true);
      this.message.set(this.t('admin.sessions.revoked', { app }));
    }, error: () => { this.revokingId.set(null); this.messageOk.set(false); this.message.set(this.t('admin.sessions.revokeFailed')); } });
  }

  /** Signs out every session except this browser's. The API keeps the current session (identified by
   *  its SSO cookie) and refuses rather than revoking everything when it cannot tell which one that is. */
  revokeOthers() {
    if (this.revokingOthers()) return;
    if (!confirm(this.t('admin.sessions.confirmSignOutOthers'))) return;
    this.revokingOthers.set(true);
    this.api.revokeOthers().subscribe({
      next: ({ revoked }) => {
        this.revokingOthers.set(false);
        this.messageOk.set(true);
        this.message.set(this.t(revoked === 1 ? 'admin.sessions.signedOutOthers.one' : 'admin.sessions.signedOutOthers.other', { n: revoked }));
        this.load();
      },
      error: (err) => {
        this.revokingOthers.set(false);
        this.messageOk.set(false);
        this.message.set(typeof err?.error?.error === 'string' ? err.error.error : this.t('admin.sessions.signOutOthersFailed'));
      },
    });
  }
}